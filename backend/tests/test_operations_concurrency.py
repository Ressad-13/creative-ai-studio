"""Concurrent appends never produce duplicate or missing sequences (PRJ-013).

Runs on SQLite and, with TEST_POSTGRES_URL, on PostgreSQL.
"""

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.core.errors import ApiError
from app.models.projects import Project, ProjectOperation
from app.services import operations as operations_service
from tests.test_projects_support import BASE, append, create_project

THREADS = 8


def run_together(count, task):
    """Start ``count`` calls of ``task(index)`` at the same moment and collect the results."""
    barrier = threading.Barrier(count)

    def wrapped(index):
        barrier.wait(timeout=10)
        return task(index)

    with ThreadPoolExecutor(max_workers=count) as pool:
        return list(pool.map(wrapped, range(count)))


def sequences(db_session, project_id):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(ProjectOperation.sequence)
            .where(ProjectOperation.project_id == uuid.UUID(project_id))
            .order_by(ProjectOperation.sequence)
        )
    )


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def test_concurrent_appends_on_the_same_base_one_wins(api, headers, db_session):
    project = create_project(api, headers)

    responses = run_together(THREADS, lambda i: append(api, headers, project["id"], 0))

    statuses = sorted(r.status_code for r in responses)
    assert statuses == [201] + [409] * (THREADS - 1), [r.text for r in responses]
    for response in responses:
        if response.status_code == 409:
            error = response.json()["error"]
            assert error["code"] == "sequence_conflict"
            assert error["head_sequence"] == 1
    assert sequences(db_session, project["id"]) == [1]
    after = api.get(f"{BASE}/{project['id']}", headers=headers).json()
    assert after["head_sequence"] == 1
    assert after["version"] == 2


def test_concurrent_retries_of_one_operation_store_it_once(api, headers, db_session):
    project = create_project(api, headers)
    client_id = str(uuid.uuid4())

    responses = run_together(
        THREADS, lambda i: append(api, headers, project["id"], 0, client_operation_id=client_id)
    )

    statuses = sorted(r.status_code for r in responses)
    assert statuses == [200] * (THREADS - 1) + [201], [r.text for r in responses]
    assert len({r.json()["id"] for r in responses}) == 1
    assert sequences(db_session, project["id"]) == [1]


def test_clients_that_retry_on_conflict_build_a_gapless_log(api, headers, db_session):
    project = create_project(api, headers)
    per_client = 3

    def client(index):
        for step in range(per_client):
            client_id = str(uuid.uuid4())
            base = 0
            for _ in range(200):
                response = append(
                    api,
                    headers,
                    project["id"],
                    base,
                    client_operation_id=client_id,
                    parameters={"client": index, "step": step},
                )
                if response.status_code in (200, 201):
                    break
                assert response.status_code == 409, response.text
                base = response.json()["error"]["head_sequence"]
            else:
                raise AssertionError("never appended")

    run_together(4, client)

    total = 4 * per_client
    assert sequences(db_session, project["id"]) == list(range(1, total + 1))
    after = api.get(f"{BASE}/{project['id']}", headers=headers).json()
    assert after["head_sequence"] == total
    assert after["version"] == 1 + total


def test_service_level_race_with_separate_sessions(app, user_factory, db_session):
    owner = user_factory()
    project = Project(owner_id=owner.id, name="Race", kind="photo")
    db_session.add(project)
    db_session.commit()
    project_id = project.id

    def task(index):
        with app.state.database.sessions() as session:
            row = session.get(Project, project_id)
            try:
                operation, created = operations_service.append_operation(
                    session,
                    row,
                    type="photo.crop",
                    parameters={"i": index},
                    base_sequence=0,
                    client_operation_id=uuid.uuid4(),
                )
                session.commit()
                return ("created", operation.sequence)
            except ApiError as error:
                session.rollback()
                return (error.code, error.extra.get("head_sequence"))

    results = run_together(THREADS, task)

    assert sorted(results) == [("created", 1)] + [("sequence_conflict", 1)] * (THREADS - 1)
    assert sequences(db_session, str(project_id)) == [1]


def test_the_database_refuses_a_duplicate_sequence(app, user_factory, db_session):
    owner = user_factory()
    project = Project(owner_id=owner.id, name="Unique", kind="audio")
    db_session.add(project)
    db_session.commit()

    def operation():
        return ProjectOperation(
            project_id=project.id,
            sequence=1,
            type="audio.gain",
            parameters={},
            client_operation_id=uuid.uuid4(),
        )

    db_session.add(operation())
    db_session.commit()
    db_session.add(operation())
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()
    count = select(func.count()).select_from(ProjectOperation)
    assert db_session.scalar(count) == 1


def _make_project(user_factory, db_session):
    owner = user_factory()
    project = Project(owner_id=owner.id, name="Stale", kind="video")
    db_session.add(project)
    db_session.commit()
    return project.id


def _append(session, project, base, client_id=None):
    operation, created = operations_service.append_operation(
        session,
        project,
        type="video.trim",
        parameters={},
        base_sequence=base,
        client_operation_id=client_id or uuid.uuid4(),
    )
    session.commit()
    return operation, created


def test_a_stale_reader_loses_at_the_conditional_update(app, user_factory, db_session):
    """Both clients read head 0; the second write is refused by the database condition."""
    project_id = _make_project(user_factory, db_session)
    sessions = app.state.database.sessions
    with sessions() as first, sessions() as second:
        stale = second.get(Project, project_id)
        assert stale.head_sequence == 0
        _append(first, first.get(Project, project_id), 0)

        # The in-memory copy still says head 0, so only the UPDATE ... WHERE catches it.
        assert stale.head_sequence == 0
        with pytest.raises(ApiError) as caught:
            _append(second, stale, 0)
        assert caught.value.code == "sequence_conflict"
        assert caught.value.extra["head_sequence"] == 1


def test_a_stale_retry_returns_the_stored_operation(app, user_factory, db_session):
    project_id = _make_project(user_factory, db_session)
    client_id = uuid.uuid4()
    sessions = app.state.database.sessions
    with sessions() as first, sessions() as second:
        stale = second.get(Project, project_id)
        stored, created = _append(first, first.get(Project, project_id), 0, client_id)
        assert created
        # The idempotency lookup runs before the write: the retry is answered, not refused.
        replayed, created = _append(second, stale, 0, client_id)
        assert not created
        assert replayed.id == stored.id


def test_the_unique_constraint_backs_up_the_head(app, user_factory, db_session):
    """If an operation already holds the next number, the append fails cleanly (409)."""
    project_id = _make_project(user_factory, db_session)
    db_session.add(
        ProjectOperation(
            project_id=project_id,
            sequence=1,
            type="video.trim",
            parameters={},
            client_operation_id=uuid.uuid4(),
        )
    )
    db_session.commit()
    with app.state.database.sessions() as session:
        with pytest.raises(ApiError) as caught:
            _append(session, session.get(Project, project_id), 0)
        assert caught.value.code == "sequence_conflict"
        # The head move was rolled back with the failed insert.
        session.expire_all()
        assert session.get(Project, project_id).head_sequence == 0
    assert sequences(db_session, str(project_id)) == [1]
