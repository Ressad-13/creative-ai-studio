import threading
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core.database import utcnow
from app.models.jobs import Job
from app.services import jobs as job_service
from app.services.jobs import JobFailure, Registry


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def database(app):
    return app.state.database


@pytest.fixture
def registry():
    return Registry()


def add_job(database, user, type="test.job", **options):
    with database.sessions() as db:
        job = job_service.enqueue(db, owner_id=user.id, type=type, **options)
        db.commit()
        return job.id


def claim(database, worker="w1", **options):
    with database.sessions() as db:
        return job_service.claim_next(db, worker, **options)


def load(database, job_id) -> Job:
    with database.sessions() as db:
        return db.get(Job, job_id)


def test_enqueue_claim_and_succeed(database, settings, user, registry):
    calls = []

    def handler(ctx):
        calls.append(ctx.payload)
        ctx.progress(50)
        assert load(database, ctx.job_id).progress == 50
        return {"answer": 42}

    registry.register("test.job", handler)
    job_id = add_job(database, user, payload={"x": 1}, max_attempts=2)
    job = claim(database)
    assert job.id == job_id and job.status == "running" and job.attempts == 1
    assert job.locked_by == "w1" and job.locked_until > utcnow()
    assert claim(database, "w2") is None
    assert job_service.run_job(database, settings, job, "w1", jobs=registry) == "succeeded"
    assert calls == [{"x": 1}]
    done = load(database, job_id)
    assert (done.status, done.progress, done.result, done.error) == (
        "succeeded",
        100,
        {"answer": 42},
        None,
    )
    assert done.locked_by is None


def test_jobs_are_claimed_oldest_first(database, user):
    first = add_job(database, user)
    second = add_job(database, user)
    assert claim(database).id == first
    assert claim(database).id == second
    assert claim(database) is None


def test_delayed_job_waits(database, user):
    job_id = add_job(database, user, run_after=utcnow() + timedelta(minutes=5))
    assert claim(database) is None
    assert claim(database, now=utcnow() + timedelta(minutes=6)).id == job_id


def test_failures_are_retried_with_backoff_then_succeed(database, settings, user, registry):
    attempts = []

    def flaky(ctx):
        attempts.append(ctx.attempt)
        if ctx.attempt < 3:
            raise RuntimeError("temporary")
        return {"ok": True}

    registry.register("test.job", flaky)
    job_id = add_job(database, user, max_attempts=3)
    moment = utcnow()
    for attempt in (1, 2):
        job = claim(database, now=moment)
        assert job.attempts == attempt
        assert job_service.run_job(database, settings, job, "w1", jobs=registry) == "queued"
        queued = load(database, job_id)
        assert queued.status == "queued"
        assert queued.error == {
            "code": "internal_error",
            "message": "La tâche a échoué de façon inattendue.",
        }
        delay = job_service.backoff_seconds(attempt)
        assert queued.run_after >= utcnow() + timedelta(seconds=delay - 2)
        # Not due before the backoff delay.
        assert claim(database, now=utcnow()) is None
        moment = queued.run_after + timedelta(seconds=1)
    job = claim(database, now=moment)
    assert job_service.run_job(database, settings, job, "w1", jobs=registry) == "succeeded"
    assert attempts == [1, 2, 3]
    assert load(database, job_id).error is None


def test_backoff_grows_and_is_capped():
    assert job_service.backoff_seconds(1) == 5
    assert job_service.backoff_seconds(2) == 10
    assert job_service.backoff_seconds(3) == 20
    assert job_service.backoff_seconds(50) == job_service.BACKOFF_MAX_SECONDS


def test_job_fails_after_max_attempts_and_calls_on_failure(database, settings, user, registry):
    failed = []

    def broken(ctx):
        raise JobFailure("upstream_down", "Try later.")

    registry.register("test.job", broken, on_failure=lambda db, job: failed.append(job.id))
    job_id = add_job(database, user, max_attempts=2)
    far = utcnow() + timedelta(days=1)
    assert (
        job_service.run_job(database, settings, claim(database, "w"), "w", jobs=registry)
        == "queued"
    )
    assert failed == []
    job = claim(database, "w", now=far)
    assert job_service.run_job(database, settings, job, "w", jobs=registry) == "failed"
    done = load(database, job_id)
    assert done.status == "failed" and done.attempts == 2
    assert done.error == {"code": "upstream_down", "message": "Try later."}
    assert failed == [job_id]
    assert claim(database, now=far + timedelta(days=1)) is None


def test_non_retryable_failure_fails_at_once(database, settings, user, registry):
    def invalid(ctx):
        raise JobFailure("bad_input", "Invalid.", retryable=False)

    registry.register("test.job", invalid)
    job_id = add_job(database, user, max_attempts=5)
    assert job_service.run_job(database, settings, claim(database), "w1", jobs=registry) == "failed"
    assert load(database, job_id).attempts == 1


def test_unknown_job_type_fails(database, settings, user, registry):
    job_id = add_job(database, user, type="nobody.handles.this")
    assert job_service.run_job(database, settings, claim(database), "w1", jobs=registry) == "failed"
    assert load(database, job_id).error["code"] == "unknown_job_type"


def test_cancelled_queued_job_is_never_run(database, user):
    job_id = add_job(database, user)
    with database.sessions() as db:
        job_service.cancel(db, db.get(Job, job_id))
        db.commit()
    assert load(database, job_id).status == "cancelled"
    assert claim(database) is None


def test_cancellation_is_honored_while_running(database, settings, user, registry):
    def long_running(ctx):
        ctx.progress(10)
        with database.sessions() as db:  # the user cancels meanwhile
            job_service.cancel(db, db.get(Job, ctx.job_id))
            db.commit()
        ctx.progress(20)  # raises JobCancelled
        raise AssertionError("not reached")

    registry.register("test.job", long_running)
    job_id = add_job(database, user)
    assert (
        job_service.run_job(database, settings, claim(database, "w"), "w", jobs=registry)
        == "cancelled"
    )
    job = load(database, job_id)
    assert job.status == "cancelled" and job.progress == 10


def test_a_finished_handler_never_overwrites_a_cancellation(database, settings, user, registry):
    def ignores_cancellation(ctx):
        with database.sessions() as db:
            job_service.cancel(db, db.get(Job, ctx.job_id))
            db.commit()
        return {"done": True}

    registry.register("test.job", ignores_cancellation)
    job_id = add_job(database, user)
    assert (
        job_service.run_job(database, settings, claim(database, "w"), "w", jobs=registry)
        == "cancelled"
    )
    assert load(database, job_id).result is None


def test_finished_jobs_cannot_be_cancelled(database, settings, user, registry):
    registry.register("test.job", lambda ctx: None)
    job_id = add_job(database, user)
    job_service.run_job(database, settings, claim(database, "w"), "w", jobs=registry)
    with database.sessions() as db, pytest.raises(job_service.JobNotCancellable):
        job_service.cancel(db, db.get(Job, job_id))


def test_expired_lease_is_claimed_again(database, settings, user, registry):
    job_id = add_job(database, user, max_attempts=3)
    crashed = claim(database, "dead-worker")
    assert claim(database, "w2") is None
    later = crashed.locked_until + timedelta(seconds=1)
    job = claim(database, "w2", now=later)
    assert job.id == job_id and job.attempts == 2 and job.locked_by == "w2"
    # The dead worker can no longer record an outcome.
    registry.register("test.job", lambda ctx: {"late": True})
    assert (
        job_service.run_job(database, settings, crashed, "dead-worker", jobs=registry) == "running"
    )
    assert job_service.run_job(database, settings, job, "w2", jobs=registry) == "succeeded"


def test_concurrent_workers_never_claim_the_same_job(database, user):
    job_ids = {add_job(database, user) for _ in range(30)}
    claimed: list[uuid.UUID] = []
    lock = threading.Lock()
    start = threading.Barrier(6)
    errors = []

    def work(name):
        try:
            start.wait()
            while True:
                job = claim(database, name)
                if job is None:
                    return
                with lock:
                    claimed.append(job.id)
        except Exception as exc:  # pragma: no cover - reported below
            errors.append(exc)

    threads = [threading.Thread(target=work, args=(f"w{i}",)) for i in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []
    assert sorted(claimed) == sorted(job_ids)
    assert len(claimed) == len(set(claimed))


def test_locked_job_is_skipped_on_postgresql(database, user):
    if database.engine.dialect.name != "postgresql":
        pytest.skip("SELECT ... FOR UPDATE SKIP LOCKED is specific to PostgreSQL")
    first = add_job(database, user)
    second = add_job(database, user)
    with database.sessions() as holder:
        # Another worker holds the row lock of the first job, mid-claim.
        holder.execute(select(Job).where(Job.id == first).with_for_update()).scalar_one()
        job = claim(database, "w2")
        assert job.id == second
        holder.rollback()
    assert claim(database, "w3").id == first


# --- API -----------------------------------------------------------------------


def test_get_job_is_owner_only(api, database, user, user_factory, auth_headers):
    job_id = add_job(database, user, type="media.thumbnail")
    response = api.get(f"/api/v1/jobs/{job_id}", headers=auth_headers(user))
    assert response.status_code == 200
    body = response.json()
    assert body == {
        "id": str(job_id),
        "type": "media.thumbnail",
        "status": "queued",
        "progress": 0,
        "attempts": 0,
        "max_attempts": 3,
        "result": None,
        "error": None,
        "created_at": body["created_at"],
        "updated_at": body["updated_at"],
    }
    assert api.get(f"/api/v1/jobs/{job_id}").status_code == 401
    other = auth_headers(user_factory())
    assert api.get(f"/api/v1/jobs/{job_id}", headers=other).status_code == 404
    assert api.get(f"/api/v1/jobs/{uuid.uuid4()}", headers=other).status_code == 404
    assert api.get("/api/v1/jobs/nope", headers=other).status_code == 422


def test_cancel_job_api(api, database, settings, user, user_factory, auth_headers):
    headers = auth_headers(user)
    job_id = add_job(database, user, type="test.job")
    other = auth_headers(user_factory())
    assert api.post(f"/api/v1/jobs/{job_id}/cancel").status_code == 401
    assert api.post(f"/api/v1/jobs/{job_id}/cancel", headers=other).status_code == 404
    response = api.post(f"/api/v1/jobs/{job_id}/cancel", headers=headers)
    assert response.status_code == 200
    assert response.json()["status"] == "cancelled"
    response = api.post(f"/api/v1/jobs/{job_id}/cancel", headers=headers)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "job_not_cancellable"


def test_running_job_can_be_cancelled_through_the_api(api, database, user, auth_headers):
    job_id = add_job(database, user, type="test.job")
    claim(database)
    response = api.post(f"/api/v1/jobs/{job_id}/cancel", headers=auth_headers(user))
    assert response.status_code == 200
    assert response.json()["status"] == "cancelled"
    assert load(database, job_id).locked_by is None


def test_failed_job_shows_its_error(api, database, settings, user, auth_headers, registry):
    registry.register(
        "test.job",
        lambda ctx: (_ for _ in ()).throw(
            JobFailure("bad_input", "Invalid input.", retryable=False)
        ),
    )
    job_id = add_job(database, user)
    job_service.run_job(database, settings, claim(database, "w"), "w", jobs=registry)
    body = api.get(f"/api/v1/jobs/{job_id}", headers=auth_headers(user)).json()
    assert body["status"] == "failed"
    assert body["error"] == {"code": "bad_input", "message": "Invalid input."}
