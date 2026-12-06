"""ORM models, one module per resource (app/models/<name>.py).

``load_all_models`` imports every module of this package so that
``Base.metadata`` describes the whole schema (Alembic, tests). Like the route
modules, a new model module is picked up without editing a shared file.
"""

import importlib
import pkgutil


def load_all_models() -> None:
    for info in sorted(pkgutil.iter_modules(__path__), key=lambda i: i.name):
        if not info.name.startswith("_"):
            importlib.import_module(f"{__name__}.{info.name}")
