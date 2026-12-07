import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from app.services import jobs as job_service
from app.workers import jobs as worker
from tests.test_media_support import image_bytes, upload_whole

BACKEND = Path(__file__).resolve().parent.parent


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def test_run_once_is_idle_without_jobs(app, settings):
    assert worker.run_once(app.state.database, settings) is None


def test_run_worker_processes_jobs_then_stops(api, headers, settings):
    for _ in range(2):
        upload_whole(api, headers, image_bytes())
    stop = threading.Event()
    count = worker.run_worker(api.app.state.database, settings, poll_interval=0.01, max_jobs=2)
    assert count == 2
    items = api.get("/api/v1/media", headers=headers).json()["items"]
    assert [item["status"] for item in items] == ["ready", "ready"]
    # With nothing to do, the loop waits on the stop event and exits when it is set.
    thread = threading.Thread(
        target=worker.run_worker,
        args=(api.app.state.database, settings),
        kwargs={"poll_interval": 0.01, "stop": stop},
    )
    thread.start()
    time.sleep(0.05)
    stop.set()
    thread.join(timeout=5)
    assert not thread.is_alive()


def test_worker_loop_survives_errors(app, settings, monkeypatch):
    calls = []

    def failing(*args, **kwargs):
        calls.append(1)
        if len(calls) >= 3:
            stop.set()
        raise RuntimeError("database down")

    stop = threading.Event()
    monkeypatch.setattr(worker, "run_once", failing)
    assert worker.run_worker(app.state.database, settings, poll_interval=0.001, stop=stop) == 0
    assert len(calls) == 3


def test_signal_handlers_request_a_graceful_stop():
    stop = threading.Event()
    previous = {sig: signal.getsignal(sig) for sig in (signal.SIGTERM, signal.SIGINT)}
    try:
        worker.install_signal_handlers(stop)
        os.kill(os.getpid(), signal.SIGTERM)
        assert stop.wait(2)
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)


def test_main_requires_a_database(monkeypatch):
    # Explicitly without database, whatever the environment says (CI sets DATABASE_URL).
    monkeypatch.setattr(
        worker, "get_settings", lambda: worker.Settings(_env_file=None, database_url=None)
    )
    assert worker.main([]) == 2


def test_handlers_are_registered_for_the_worker():
    job_service.load_handlers()
    assert job_service.registry.get("media.thumbnail") is not None


def test_worker_process_stops_on_sigterm(app, settings, database_url, tmp_path):
    """python -m app.workers.jobs runs, then exits cleanly on SIGTERM."""
    env = {
        **os.environ,
        "DATABASE_URL": database_url,
        "MEDIA_STORAGE_PATH": str(settings.media_storage_path),
        "APP_ENV": "test",
        "REDIS_URL": "",
    }
    process = subprocess.Popen(  # noqa: S603
        [sys.executable, "-m", "app.workers.jobs", "--poll-interval", "0.05"],
        cwd=tmp_path,
        env={**env, "PYTHONPATH": str(BACKEND)},
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        time.sleep(1.0)
        assert process.poll() is None
        process.send_signal(signal.SIGTERM)
        assert process.wait(timeout=10) == 0
    finally:
        if process.poll() is None:
            process.kill()


def test_worker_process_loads_every_model(tmp_path) -> None:
    """python -m app.workers.jobs imports no route module, so it must load the models
    itself; otherwise the first claim fails on the media -> users foreign key."""
    import subprocess
    import sys
    import textwrap

    url = f"sqlite:///{tmp_path / 'worker.db'}"
    setup = textwrap.dedent(
        f"""
        import hashlib, io, uuid
        from pathlib import Path
        from PIL import Image
        from app.core.database import Database
        from app.models import load_all_models
        from app.models.media import Media
        from app.models.users import User
        from app.services import jobs, media
        from app.services.storage import LocalStorage
        load_all_models()
        database = Database({url!r})
        database.create_all()
        buffer = io.BytesIO()
        Image.new("RGB", (64, 48), "red").save(buffer, "PNG")
        with database.sessions() as db:
            user = User(email="w@example.com", display_name="W")
            db.add(user)
            db.flush()
            media_id = uuid.uuid4()
            key = media.storage_key(user.id, media_id)
            LocalStorage(Path({str(tmp_path / "media")!r})).put(key, buffer.getvalue())
            db.add(Media(id=media_id, owner_id=user.id, filename="r.png",
                         content_type="image/png", size_bytes=len(buffer.getvalue()),
                         checksum_sha256=hashlib.sha256(buffer.getvalue()).hexdigest(),
                         status="processing", storage_key=key))
            jobs.enqueue(db, owner_id=user.id, type="media.thumbnail",
                         payload={{"media_id": str(media_id)}}, resource_id=media_id)
            db.commit()
        """
    )
    run = textwrap.dedent(
        f"""
        from pathlib import Path
        from app.core.config import Settings
        from app.core.database import Database
        from app.workers.jobs import run_once
        settings = Settings(_env_file=None, database_url={url!r},
                            media_storage_path=Path({str(tmp_path / "media")!r}))
        result = run_once(Database({url!r}), settings)
        assert result is not None, "no job claimed"
        print(result[1])
        """
    )
    env = {k: v for k, v in os.environ.items() if k != "DATABASE_URL"}
    for code in (setup, run):
        done = subprocess.run(  # noqa: S603 - fixed test code, current interpreter
            [sys.executable, "-c", code],
            cwd=Path(__file__).resolve().parents[1],
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
        )
        assert done.returncode == 0, done.stderr
    assert done.stdout.strip() == "succeeded", done.stderr
    assert "NoReferencedTableError" not in done.stderr, done.stderr
