"""Dispatch one locally created run without claiming other Supabase jobs."""
import argparse
import json
import os
from pathlib import Path
import runpy
import sys
import time
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
stack = runpy.run_path(str(ROOT / 'scripts/local-stack.py'))
os.environ.update(stack['environment']('backend'))
sys.path.insert(0, str(stack['BACKEND']))
os.chdir(stack['BACKEND'])

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker
from app.core.config import get_settings
from app.core.db import engine
from app.models.integration import Dispatch
from app.services.analysis import cipher, now
from app.services.dispatch import dispatch_once


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run-id', required=True, type=UUID)
    run_id = parser.parse_args().run_id

    class ScopedSession(Session):
        def scalar(self, statement, *args, **kwargs):
            if any(item.get('entity') is Dispatch for item in getattr(statement, 'column_descriptions', [])):
                statement = statement.where(Dispatch.run_id == run_id)
            return super().scalar(statement, *args, **kwargs)

    sessions = sessionmaker(bind=engine, class_=ScopedSession, expire_on_commit=False)
    with sessions.begin() as db:
        row = db.scalar(select(Dispatch).where(Dispatch.run_id == run_id).with_for_update())
        if row is None:
            raise SystemExit('Run dispatch not found.')
        payload = json.loads(cipher().decrypt(row.encrypted_envelope.encode()))
        if payload.get('callback_base_url') != get_settings().ai_callback_base_url:
            raise SystemExit('Refusing to dispatch a job that does not belong to the local backend.')
        if payload.get('run_id') != str(run_id):
            raise SystemExit('Run envelope does not match the requested run.')
        if row.status == 'pending' and (row.lease_until is None or row.lease_until <= now()):
            row.next_attempt_at = now()
    for _ in range(120):
        dispatch_once(sessions=sessions)
        with sessions() as db:
            row = db.scalar(select(Dispatch).where(Dispatch.run_id == run_id))
            status, error = row.status, row.last_error
        print(f'Local run {run_id}: dispatch={status}, error={error or "none"}', flush=True)
        if status == 'accepted':
            return
        if status == 'failed':
            raise SystemExit('AI-service rejected this run; inspect its logs.')
        time.sleep(1)
    raise SystemExit('Dispatch remains pending; inspect the local dispatcher log.')


if __name__ == '__main__':
    main()
