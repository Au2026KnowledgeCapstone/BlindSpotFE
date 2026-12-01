"""Safely dispatch only jobs created for this local backend/AI pair.

Run with BlindSpotBE/.venv/bin/python scripts/local-dispatcher.py. Unlike the
shared dispatcher, this process checks each envelope's encryption and callback
URL, then leases one matching run at a time.
"""
import json
import os
from pathlib import Path
import runpy
import sys
import time
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
stack = runpy.run_path(str(ROOT / "scripts/local-stack.py"))
os.environ.update(stack["environment"]("backend"))
sys.path.insert(0, str(stack["BACKEND"]))
os.chdir(stack["BACKEND"])

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.models.integration import Dispatch
from app.models.runs import AnalysisRun
from app.services.analysis import cipher, now
from app.services.dispatch import dispatch_once


def local_candidates():
    callback_url = get_settings().ai_callback_base_url.rstrip("/")
    with SessionLocal() as db:
        rows = db.execute(
            select(Dispatch.id, Dispatch.run_id, Dispatch.encrypted_envelope)
            .join(AnalysisRun, AnalysisRun.id == Dispatch.run_id)
            .where(Dispatch.status == "pending", AnalysisRun.status == "queued")
            .order_by(Dispatch.created_at)
            .limit(500)
        ).all()
    for dispatch_id, run_id, encrypted in rows:
        try:
            envelope = json.loads(cipher().decrypt(encrypted.encode()))
        except Exception:
            continue
        if envelope.get("callback_base_url", "").rstrip("/") == callback_url:
            yield dispatch_id, run_id


def scoped_sessions(run_id):
    class ScopedSession(Session):
        def scalar(self, statement, *args, **kwargs):
            if any(item.get("entity") is Dispatch for item in getattr(statement, "column_descriptions", [])):
                statement = statement.where(Dispatch.run_id == run_id)
            return super().scalar(statement, *args, **kwargs)

    return sessionmaker(bind=engine, class_=ScopedSession, expire_on_commit=False)


def main():
    print("Local dispatcher watching only localhost callback jobs.", flush=True)
    while True:
        worked = False
        for dispatch_id, run_id in local_candidates():
            with SessionLocal.begin() as db:
                row = db.scalar(select(Dispatch).where(Dispatch.id == dispatch_id).with_for_update())
                run = db.scalar(select(AnalysisRun).where(AnalysisRun.id == run_id).with_for_update())
                if row is None or run is None or row.status != "pending" or run.status != "queued":
                    continue
                if row.lease_until is not None and row.lease_until > now():
                    continue
                # A hosted dispatcher cannot decrypt local envelopes. Clear its
                # backoff only for that known foreign-key error; respect local
                # worker backoff for every other failure.
                if row.last_error == "InvalidToken":
                    row.next_attempt_at = now()
            if dispatch_once(sessions=scoped_sessions(run_id)):
                worked = True
                with SessionLocal() as db:
                    row = db.scalar(select(Dispatch).where(Dispatch.id == dispatch_id))
                    print(
                        f"Local run {run_id}: dispatch={row.status}, error={row.last_error or 'none'}",
                        flush=True,
                    )
        if not worked:
            time.sleep(1)


if __name__ == "__main__":
    main()
