"""Run the sibling repositories together without changing their hosted configuration.

Use BlindSpotBE/.venv/bin/python scripts/local-stack.py {backend,ai,frontend}.
Each command remains in the foreground so its terminal shows diagnostic output.
"""
import os
from pathlib import Path
import secrets
import sys
from cryptography.fernet import Fernet
from dotenv import dotenv_values
from sqlalchemy.engine import make_url

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT.parent / 'BlindSpotBE'
AI = ROOT.parent / 'aiservice'
CONFIG = ROOT / '.env.local-stack'


def configuration():
    if not CONFIG.exists():
        descriptor = os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, 'w') as stream:
            stream.write('SERVICE_TOKEN=' + secrets.token_urlsafe(48) + '\n')
            for key in ('AUTH_FLOW_ENCRYPTION_KEY', 'DISPATCH_ENCRYPTION_KEY', 'DOWNLOAD_SIGNING_KEY'):
                stream.write(key + '=' + Fernet.generate_key().decode() + '\n')
    return dict(dotenv_values(CONFIG))


def environment(component):
    shared = configuration()
    backend = {key: value for key, value in dotenv_values(BACKEND / '.env').items() if value is not None}
    ai = {key: value for key, value in dotenv_values(AI / '.env').items() if value is not None}
    env = dict(os.environ)
    env.update(ai if component == 'ai' else backend)
    if component == 'ai':
        db_url = make_url(ai['DATABASE_URL'])
        if db_url.host not in ('localhost', '127.0.0.1'):
            raise SystemExit('AI-service debug database must be local.')
        env.update(SERVICE_TOKEN=shared['SERVICE_TOKEN'], ENGINE='mvp',
                   DATABASE_URL=db_url.set(database='aiservice_debug').render_as_string(hide_password=False),
                   VERIFICATION_ENABLED='true', EVIDENCE_SINK='outbox',
                   VERIFICATION_AUTH_POST_URLS=shared.get('VERIFICATION_AUTH_POST_URLS', ai.get('VERIFICATION_AUTH_POST_URLS', '')),
                   VERIFICATION_SERVICE_ORIGINS=shared.get('VERIFICATION_SERVICE_ORIGINS', ai.get('VERIFICATION_SERVICE_ORIGINS', '')))
        if not env.get('AI_API_KEY') and backend.get('AI_API_KEY'):
            env['AI_API_KEY'] = backend['AI_API_KEY']
    elif component in ('backend', 'dispatch'):
        if shared.get('BACKEND_DATABASE_URL'):
            env['DATABASE_URL'] = shared['BACKEND_DATABASE_URL']
        env.update(AI_SERVICE_URL='http://localhost:8002', AI_SERVICE_TOKEN=shared['SERVICE_TOKEN'],
                   AI_CALLBACK_BASE_URL='http://localhost:8001/internal/v1', AI_ENGINE='mvp',
                   APP_ENV='development', AUTH_FRONTEND_ORIGINS='http://localhost:3000',
                   AUTH_BACKEND_ORIGIN='http://localhost:8001', AUTH_EMAIL_FRONTEND_ORIGIN='http://localhost:3000',
                   AUTH_COOKIE_SAMESITE='lax', STORAGE_BACKEND='local',
                   PRIVATE_STORAGE_DIR=str(ROOT / '.local' / 'evidence'))
        for key in ('AUTH_FLOW_ENCRYPTION_KEY', 'DISPATCH_ENCRYPTION_KEY', 'DOWNLOAD_SIGNING_KEY'):
            env[key] = backend.get(key) or shared[key]
    else:
        # Only the frontend's own env files belong in the Node process.
        env = dict(os.environ)
        env['NEXT_PUBLIC_API_BASE_URL'] = 'http://localhost:8001'
    return env


def main():
    component = sys.argv[1] if len(sys.argv) == 2 else ''
    commands = {
        'backend': (BACKEND, [str(BACKEND / '.venv/bin/uvicorn'), 'main:app', '--host', '127.0.0.1', '--port', '8001']),
        'ai': (AI, [str(AI / '.venv/bin/uvicorn'), 'app.main:app', '--host', '127.0.0.1', '--port', '8002', '--workers', '1']),
        'frontend': (ROOT, ['npm', 'run', 'dev', '--', '--hostname', 'localhost', '--port', '3000']),
        'dispatch': (BACKEND, [str(BACKEND / '.venv/bin/python'), '-m', 'app.services.dispatch']),
    }
    if component not in commands:
        raise SystemExit('Choose backend, ai, frontend, or dispatch.')
    if component == 'dispatch':
        raise SystemExit('Dispatcher is intentionally disabled: the backend shares the existing Supabase database. Running another dispatcher could claim hosted jobs. Verification calls AI-service directly and does not need it.')
    env = environment(component)
    cwd, command = commands[component]
    os.chdir(cwd)
    os.execvpe(command[0], command, env)


if __name__ == '__main__':
    main()
