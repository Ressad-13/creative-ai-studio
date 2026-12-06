"""Alembic environment: the schema of app.models, the URL of the app settings.

Migrations are coordinator-owned (PARALLEL_DEVELOPMENT.md): tracks change models
in app/models/<name>.py; the coordinator generates the migration at integration
(.venv/bin/alembic revision --autogenerate -m "...") and tests/test_migrations.py
checks that the migrations produce exactly the models' schema.
"""

from alembic import context
from sqlalchemy import create_engine

from app.core.config import Settings
from app.core.database import Base, sqlalchemy_url
from app.models import load_all_models

load_all_models()
target_metadata = Base.metadata


def database_url() -> str:
    url = context.config.attributes.get("database_url") or Settings().database_url
    if not url:
        raise RuntimeError("DATABASE_URL is not set")
    return sqlalchemy_url(url)


def run_migrations_offline() -> None:
    context.configure(
        url=database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        render_as_batch=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connection = context.config.attributes.get("connection")
    if connection is not None:
        context.configure(
            connection=connection, target_metadata=target_metadata, render_as_batch=True
        )
        with context.begin_transaction():
            context.run_migrations()
        return
    engine = create_engine(database_url())
    with engine.connect() as connection:
        context.configure(
            connection=connection, target_metadata=target_metadata, render_as_batch=True
        )
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
