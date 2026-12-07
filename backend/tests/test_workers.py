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
