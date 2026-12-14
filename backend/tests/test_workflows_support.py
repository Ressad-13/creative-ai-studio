"""Helpers of the workflow tests (no tests here)."""

from __future__ import annotations

import uuid

from app.core.database import Database
from app.services import jobs as job_service
from app.services.previews import THUMBNAIL_JOB
from app.services.workflows_engine import WORKFLOW_JOB

URL = "/api/v1/workflows"


def node(node_id: str, type_: str, x: float = 0, y: float = 0, **params) -> dict:
    return {"id": node_id, "type": type_, "position": {"x": x, "y": y}, "params": params}


def edge(edge_id: str, source: str, target: str, source_port="image", target_port="image"):
    return {
        "id": edge_id,
        "source": source,
        "source_port": source_port,
        "target": target,
        "target_port": target_port,
    }


def pipeline(media_id: uuid.UUID | str | None = None, *steps: dict) -> dict:
    """media_input -> steps... -> output, connected in order."""
    params = {"media_id": str(media_id)} if media_id else {}
    nodes = [node("in", "media_input", **params), *steps, node("out", "output")]
    edges = [
        edge(f"e{index}", nodes[index]["id"], nodes[index + 1]["id"])
        for index in range(len(nodes) - 1)
    ]
    return {"nodes": nodes, "edges": edges}


def create_workflow(api, headers, graph: dict, **fields) -> dict:
    response = api.post(URL, json={"name": "Test flow", "graph": graph, **fields}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def start_run(api, headers, workflow_id: str, **body) -> dict:
    response = api.post(f"{URL}/{workflow_id}/runs", json=body or None, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def run_jobs(database: Database, settings, types: list[str], worker: str = "w1") -> list[str]:
    """Claim and run every due job of these types; returns their resulting statuses."""
    statuses = []
    while True:
        with database.sessions() as db:
            job = job_service.claim_next(db, worker, types=types)
        if job is None:
            return statuses
        statuses.append(job_service.run_job(database, settings, job, worker))


def run_workflow_jobs(database: Database, settings) -> list[str]:
    return run_jobs(database, settings, [WORKFLOW_JOB])


def run_thumbnail_jobs(database: Database, settings) -> list[str]:
    return run_jobs(database, settings, [THUMBNAIL_JOB])
