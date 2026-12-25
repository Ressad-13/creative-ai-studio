"""Execution of a workflow run: the background job ``workflow.run``.

The job takes the run's graph snapshot, validates it again, then executes the
nodes that lead to an output in topological order. Each node's state (running,
succeeded, failed, cancelled) and the run's journal are committed as soon as they
change, in their own transactions, so clients polling the run see live progress.

* Image nodes pass an image to the next ones. Each image a node produces is stored
  (``media/<owner>/workflow-runs/<run>/<node>.<ext>``, inside the owner's prefix:
  removed with the account, never mistaken for an orphaned media file) so that a
  failed run can be resumed from the node that failed: nodes already succeeded are
  not executed again. These files are removed once the run succeeds or is deleted.
* An output node creates a new media of the owner (the original is never changed),
  in the same transaction as the node's success, so a resumed run never saves the
  same output twice. The new media then goes through the usual media job
  (checksum, thumbnail), exactly like an imported file.
* A failure fails the node and the run at once (no automatic retry: the job has
  ``max_attempts=1``); the user resumes it. Cancellation (POST .../cancel, through
  the job queue) is honored between nodes and at every progress checkpoint.
* The AI generation node calls the generation engine configured on the server
  (app/services/generation_engines.py); without one, the graph is invalid
  (``node_unavailable``) and nothing is simulated.
"""

from __future__ import annotations

import hashlib
import io
import logging
import uuid
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.database import Database, utcnow
from app.models.jobs import Job
from app.models.media import Media
from app.models.projects import Project
from app.models.workflows import (
    LOG_MESSAGE_MAX_LENGTH,
    WorkflowRun,
    WorkflowRunLog,
    WorkflowRunNode,
)
from app.services import jobs as job_service
from app.services import workflows_images as images
from app.services.generation_engines import (
    EngineContext,
    GenerationEngineError,
    GenerationOutput,
    GenerationTask,
    InputMedia,
    get_engine,
)
from app.services.jobs import JobCancelled, JobContext, JobFailure, register_handler
from app.services.previews import THUMBNAIL_JOB
from app.services.storage import ObjectNotFoundError, Storage
from app.services.workflows_graph import (
    AI_NODE,
    MEDIA_INPUT_NODE,
    NODE_TYPES,
    OUTPUT_NODE,
    inputs_of,
    resolved_params,
    validate_graph,
)

logger = logging.getLogger("app.workflows")

WORKFLOW_JOB = "workflow.run"
ACTIVE_RUN_STATUSES = ("queued", "running")
GENERATED_TYPES = {"image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp"}


class NodeFailure(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def engine_available(settings: Settings) -> bool:
    engine = get_engine(settings)
    return engine is not None and "image" in set(engine.kinds())


def run_storage_prefix(owner_id: uuid.UUID, run_id: uuid.UUID) -> str:
    return f"media/{owner_id.hex}/workflow-runs/{run_id.hex}"


def intermediate_key(owner_id: uuid.UUID, run_id: uuid.UUID, node_id: str, fmt: str) -> str:
    return f"{run_storage_prefix(owner_id, run_id)}/{node_id}.{images.EXTENSIONS[fmt]}"


def delete_run_files(storage: Storage, owner_id: uuid.UUID, run_id: uuid.UUID) -> None:
    storage.delete_prefix(run_storage_prefix(owner_id, run_id))


# --- State updates (each in its own committed transaction) ---------------------


def add_log(
    db: Session, run_id: uuid.UUID, message: str, *, level: str = "info", node_id: str | None = None
) -> None:
    """Append to the run's journal in ``db`` (the caller commits)."""
    db.add(
        WorkflowRunLog(
            run_id=run_id,
            level=level,
            node_id=node_id,
            message=message[:LOG_MESSAGE_MAX_LENGTH],
            created_at=utcnow(),
        )
    )


class RunState:
    """Writes of a running job: node states, run status, journal."""

    def __init__(self, database: Database, run_id: uuid.UUID) -> None:
        self.database = database
        self.run_id = run_id

    def log(self, message: str, *, level: str = "info", node_id: str | None = None) -> None:
        with self.database.sessions() as db:
            add_log(db, self.run_id, message, level=level, node_id=node_id)
            db.commit()

    def node(self, node_id: str, *, log: str | None = None, level: str = "info", **values: Any):
        with self.database.sessions() as db:
            db.execute(
                update(WorkflowRunNode)
                .where(WorkflowRunNode.run_id == self.run_id, WorkflowRunNode.node_id == node_id)
                .values(updated_at=utcnow(), **values)
            )
            if log:
                add_log(db, self.run_id, log, level=level, node_id=node_id)
            db.commit()

    def run(self, *, only_if: tuple[str, ...], log: str | None = None, **values: Any) -> bool:
        """Update the run if its status is in ``only_if`` (a cancellation always wins)."""
        with self.database.sessions() as db:
            updated = db.execute(
                update(WorkflowRun)
                .where(WorkflowRun.id == self.run_id, WorkflowRun.status.in_(only_if))
                .values(updated_at=utcnow(), **values)
            ).rowcount
            if updated and log:
                add_log(db, self.run_id, log, level="error" if values.get("error") else "info")
            db.commit()
        return bool(updated)


# --- Job hooks ---------------------------------------------------------------------


def _run_of_job(db: Session, job: Job) -> WorkflowRun | None:
    return db.scalar(
        select(WorkflowRun)
        .where(WorkflowRun.job_id == job.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _on_cancel(db: Session, job: Job) -> None:
    run = _run_of_job(db, job)
    if run is None or run.status not in ACTIVE_RUN_STATUSES:
        return
    now = utcnow()
    run.status = "cancelled"
    run.finished_at = now
    db.execute(
        update(WorkflowRunNode)
        .where(WorkflowRunNode.run_id == run.id, WorkflowRunNode.status == "running")
        .values(status="cancelled", finished_at=now, updated_at=now)
    )
    add_log(db, run.id, "Exécution annulée.")


def _on_failure(db: Session, job: Job) -> None:
    """A failure the handler did not record itself (unexpected error, unknown type)."""
    run = _run_of_job(db, job)
    if run is None or run.status not in ACTIVE_RUN_STATUSES:
        return
    error = job.error if isinstance(job.error, dict) else {}
    run.status = "failed"
    run.finished_at = utcnow()
    run.error = {
        "code": str(error.get("code", "internal_error")),
        "message": str(error.get("message", "The run failed unexpectedly.")),
        "node_id": None,
    }
    add_log(db, run.id, f"Exécution échouée : {run.error['message']}", level="error")


# --- Node execution ----------------------------------------------------------------


Value = images.Picture | str


class Executor:
    """Executes the nodes of one run attempt."""

    def __init__(self, ctx: JobContext, run: WorkflowRun) -> None:
        self.ctx = ctx
        self.run = run
        self.graph = run.graph
        self.nodes = {node["id"]: node for node in run.graph.get("nodes") or []}

    # Inputs
    def _media_input(self, params: dict[str, Any]) -> images.Picture:
        raw = params.get("media_id") or (
            str(self.run.input_media_id) if self.run.input_media_id else None
        )
        if not raw:
            raise NodeFailure(
                "input_missing",
                ("Aucune image : choisis-en une dans l'étape ou donne-en une à l'exécution."),
            )
        try:
            media_id = uuid.UUID(str(raw))
        except ValueError as exc:
            raise NodeFailure(
                "input_missing", ("L'identifiant de l'image choisie est invalide.")
            ) from exc
        with self.ctx.database.sessions() as db:
            media = db.scalar(
                select(Media).where(Media.id == media_id, Media.owner_id == self.run.owner_id)
            )
        if media is None:
            raise NodeFailure("media_not_found", "L'image n'est plus dans ta bibliothèque.")
        if media.status != "ready":
            raise NodeFailure("media_not_ready", "L'image n'est pas prête (traitement en cours).")
        fmt = images.INPUT_FORMATS.get(media.content_type)
        if fmt is None:
            raise NodeFailure(
                "unsupported_input",
                (
                    "Seules les images JPEG, PNG, WebP et TIFF peuvent être traitées sur le "
                    "serveur (les fichiers HEIC, RAW, vidéo et audio ne sont décodés que sur ton "
                    "appareil)."
                ),
            )
        try:
            with self.ctx.storage.open(media.storage_key) as source:
                return images.decode(source, fmt)
        except ObjectNotFoundError as exc:
            raise NodeFailure(
                "file_missing", ("Le fichier enregistré de l'image est introuvable.")
            ) from exc

    def _generate(self, prompt: str, reference: images.Picture | None) -> images.Picture:
        engine = get_engine(self.ctx.settings)
        if engine is None or "image" not in set(engine.kinds()):
            raise NodeFailure(
                "node_unavailable", "Aucun moteur de génération n'est configuré sur ce serveur."
            )
        inputs = []
        if reference is not None:
            data = images.encode(reference)
            inputs.append(
                InputMedia(
                    # The reference is an image of this run, not a media: the run id names it.
                    media_id=self.run.id,
                    content_type=images.CONTENT_TYPES[reference.format],
                    width=reference.width,
                    height=reference.height,
                    duration_ms=None,
                    open=lambda: io.BytesIO(data),  # type: ignore[arg-type, return-value]
                )
            )
        task = GenerationTask(
            generation_id=self.run.id, kind="image", prompt=prompt, parameters={}, inputs=inputs
        )
        try:
            output = engine.generate(
                task,
                EngineContext(
                    progress=lambda _value: self.ctx.check_cancelled(),
                    check_cancelled=self.ctx.check_cancelled,
                ),
            )
        except GenerationEngineError as error:
            raise NodeFailure(error.code, error.message) from error
        if not isinstance(output, GenerationOutput) or not isinstance(output.data, bytes):
            raise NodeFailure("invalid_engine_output", "Le moteur n'a renvoyé aucun fichier.")
        fmt = GENERATED_TYPES.get(output.content_type)
        if fmt is None or not output.data:
            raise NodeFailure(
                "invalid_engine_output", ("Le moteur a renvoyé un fichier inutilisable.")
            )
        try:
            return images.decode(output.data, fmt)
        except images.ImageOperationError as exc:
            raise NodeFailure(
                "invalid_engine_output", "Le résultat du moteur ne peut pas être décodé."
            ) from exc

    def execute(self, node_id: str, values: dict[str, Value]) -> Value | None:
        node = self.nodes[node_id]
        node_type = NODE_TYPES[node["type"]]
        params = resolved_params(node_type, node.get("params") or {})
        inputs: dict[str, Value] = {
            port: values[source] for port, (source, _p) in inputs_of(self.graph, node_id).items()
        }

        def image() -> images.Picture:
            value = inputs.get("image")
            if not isinstance(value, images.Picture):
                raise NodeFailure("missing_input", "L'entrée image n'a pas d'image.")
            return value

        kind = node_type.type
        if kind == MEDIA_INPUT_NODE:
            return self._media_input(params)
        if kind == "text":
            return str(params["text"])
        if kind == "resize":
            return images.resize(image(), params["width"], params["height"], params["mode"])
        if kind == "crop":
            return images.crop(
                image(), params["left"], params["top"], params["width"], params["height"]
            )
        if kind == "rotate":
            return images.rotate(image(), params["angle"], params["expand"])
        if kind == "convert":
            return images.convert(image(), params["format"], params["quality"])
        if kind == "adjust":
            return images.adjust(
                image(), params["brightness"], params["contrast"], params["saturation"]
            )
        if kind == "watermark":
            text = inputs.get("text")
            text = text if isinstance(text, str) and text.strip() else params["text"]
            return images.watermark(
                image(),
                str(text or ""),
                params["position"],
                params["opacity"],
                params["size"],
                params["color"],
            )
        if kind == AI_NODE:
            prompt = inputs.get("prompt")
            if not isinstance(prompt, str) or not prompt.strip():
                raise NodeFailure("missing_input", "La description est vide.")
            reference = inputs.get("image")
            return self._generate(
                prompt.strip(), reference if isinstance(reference, images.Picture) else None
            )
        if kind == OUTPUT_NODE:
            return None
        raise NodeFailure("unknown_node_type", "Type d'étape inconnu.")

    # Outputs
    def store_intermediate(self, node_id: str, picture: images.Picture) -> dict[str, Any]:
        data = images.encode(picture)
        key = intermediate_key(self.run.owner_id, self.run.id, node_id, picture.format)
        self.ctx.storage.put(key, data)
        return {
            "kind": "image",
            "key": key,
            "format": picture.format,
            "quality": picture.quality,
            "width": picture.width,
            "height": picture.height,
        }

    def load_intermediate(self, output: dict[str, Any] | None) -> Value | None:
        """The value a succeeded node produced, or None if it must run again."""
        if not isinstance(output, dict):
            return None
        if output.get("kind") == "text":
            return str(output.get("text", ""))
        if output.get("kind") != "image":
            return None
        try:
            with self.ctx.storage.open(str(output["key"])) as source:
                return images.decode(
                    source, str(output["format"]), int(output.get("quality") or 90)
                )
        except (ObjectNotFoundError, images.ImageOperationError, KeyError, ValueError):
            return None

    def _project_id(self, db: Session) -> uuid.UUID | None:
        if self.run.project_id is None:
            return None
        project = db.get(Project, self.run.project_id)
        if project is None or project.deleted_at is not None:
            return None
        return project.id

    def save_output(self, node_id: str, picture: images.Picture) -> uuid.UUID:
        """A new media with the image, committed with the node's success."""
        from app.services import media as media_service

        data = images.encode(picture)
        if len(data) > self.ctx.settings.media_max_upload_bytes:
            raise NodeFailure("output_too_large", "L'image dépasse la taille maximale d'un média.")
        params = self.nodes[node_id].get("params") or {}
        stem = str(params.get("filename") or "").strip() or f"{self.run.workflow_name}-{node_id}"
        filename = f"{stem}.{images.EXTENSIONS[picture.format]}"
        now = utcnow()
        with self.ctx.database.sessions() as db:
            media = media_service.create_media(
                db,
                owner_id=self.run.owner_id,
                filename=filename,
                content_type=images.CONTENT_TYPES[picture.format],
                size_bytes=len(data),
                checksum_sha256=hashlib.sha256(data).hexdigest(),
                project_id=self._project_id(db),
                max_upload_bytes=self.ctx.settings.media_max_upload_bytes,
            )
            media.width, media.height = picture.width, picture.height
            self.ctx.check_cancelled()
            self.ctx.storage.put(media.storage_key, data)
            media.received_bytes = media.size_bytes
            media.status = "processing"
            media_service.touch(media)
            job_service.enqueue(
                db,
                owner_id=self.run.owner_id,
                type=THUMBNAIL_JOB,
                payload={"media_id": str(media.id)},
                resource_id=media.id,
            )
            db.execute(
                update(WorkflowRunNode)
                .where(WorkflowRunNode.run_id == self.run.id, WorkflowRunNode.node_id == node_id)
                .values(
                    status="succeeded",
                    output_media_id=media.id,
                    output={
                        "kind": "media",
                        "media_id": str(media.id),
                        "format": picture.format,
                        "width": picture.width,
                        "height": picture.height,
                    },
                    error=None,
                    finished_at=now,
                    updated_at=now,
                )
            )
            add_log(
                db,
                self.run.id,
                (
                    f"« {media.filename} » enregistrée dans la bibliothèque ({picture.width} × "
                    f"{picture.height} px)."
                ),
                node_id=node_id,
            )
            db.commit()
            return media.id


def _fail(state: RunState, node_id: str, code: str, message: str) -> JobFailure:
    now = utcnow()
    state.node(
        node_id,
        status="failed",
        error={"code": code, "message": message},
        finished_at=now,
        log=f"Échec : {message}",
        level="error",
    )
    state.run(
        only_if=ACTIVE_RUN_STATUSES,
        status="failed",
        error={"code": code, "message": message, "node_id": node_id},
        finished_at=now,
        log="Exécution échouée.",
    )
    return JobFailure(code, message, retryable=False)


def _cancel_running_nodes(database: Database, run_id: uuid.UUID) -> None:
    now = utcnow()
    with database.sessions() as db:
        db.execute(
            update(WorkflowRunNode)
            .where(WorkflowRunNode.run_id == run_id, WorkflowRunNode.status == "running")
            .values(status="cancelled", finished_at=now, updated_at=now)
        )
        db.commit()


@register_handler(WORKFLOW_JOB, on_cancel=_on_cancel, on_failure=_on_failure, max_attempts=1)
def run_workflow(ctx: JobContext) -> dict[str, Any]:
    try:
        run_id = uuid.UUID(str(ctx.payload.get("run_id")))
    except ValueError as exc:
        raise JobFailure("invalid_payload", "The job has no run id.", retryable=False) from exc
    run = ctx.db.get(WorkflowRun, run_id)
    if run is None or run.owner_id != ctx.owner_id:
        raise JobFailure("run_missing", "L'exécution n'existe pas.", retryable=False)
    rows = {
        row.node_id: row
        for row in ctx.db.scalars(select(WorkflowRunNode).where(WorkflowRunNode.run_id == run.id))
    }
    ctx.db.rollback()  # read only: release the snapshot (the states are written apart)
    state = RunState(ctx.database, run.id)

    validation = validate_graph(
        run.graph, engine_available=engine_available(ctx.settings), trigger=run.trigger
    )
    if not validation.valid:
        first = next(issue for issue in validation.issues if issue.severity == "error")
        message = f"L'automatisation n'est pas valide : {first.message}"
        state.run(
            only_if=ACTIVE_RUN_STATUSES,
            status="failed",
            error={"code": "workflow_invalid", "message": message, "node_id": first.node_id},
            finished_at=utcnow(),
            log=message,
        )
        raise JobFailure("workflow_invalid", message, retryable=False)

    started = state.run(
        only_if=ACTIVE_RUN_STATUSES,
        status="running",
        started_at=run.started_at or utcnow(),
        log=f"Exécution lancée (tentative {run.attempt}).",
    )
    if not started:
        raise JobCancelled()

    executor = Executor(ctx, run)
    values: dict[str, Value] = {}
    outputs: list[str] = []
    order = validation.order
    try:
        for index, node_id in enumerate(order):
            ctx.check_cancelled()
            node_type = NODE_TYPES[executor.nodes[node_id]["type"]]
            row = rows.get(node_id)
            if row is not None and row.status == "succeeded":
                if node_type.type == OUTPUT_NODE and row.output_media_id is not None:
                    outputs.append(str(row.output_media_id))
                    continue
                kept = executor.load_intermediate(row.output)
                if kept is not None:
                    values[node_id] = kept
                    continue
            state.node(
                node_id,
                status="running",
                error=None,
                started_at=utcnow(),
                finished_at=None,
                log=f"{node_type.label} : démarrée.",
            )
            try:
                value = executor.execute(node_id, values)
                if node_type.type == OUTPUT_NODE:
                    source = values.get(inputs_of(run.graph, node_id)["image"][0])
                    if not isinstance(source, images.Picture):
                        raise NodeFailure("missing_input", "L'entrée image n'a pas d'image.")
                    outputs.append(str(executor.save_output(node_id, source)))
                else:
                    assert value is not None
                    if isinstance(value, images.Picture):
                        output = executor.store_intermediate(node_id, value)
                        summary = f"{value.width} × {value.height} px, {value.format.upper()}"
                    else:
                        output = {"kind": "text", "text": value}
                        summary = f"{len(value)} caractères"
                    values[node_id] = value
                    state.node(
                        node_id,
                        status="succeeded",
                        output=output,
                        error=None,
                        finished_at=utcnow(),
                        log=f"{node_type.label} : terminée ({summary}).",
                    )
            except (JobCancelled, JobFailure):
                raise
            except (NodeFailure, images.ImageOperationError) as error:
                raise _fail(state, node_id, error.code, error.message) from error
            except Exception as error:
                logger.exception("workflow run %s: node %s failed", run.id, node_id)
                raise _fail(
                    state, node_id, "internal_error", "L'étape a échoué de façon inattendue."
                ) from error
            ctx.progress(round((index + 1) * 100 / max(1, len(order))))
    except JobCancelled:
        _cancel_running_nodes(ctx.database, run.id)
        raise

    finished = state.run(
        only_if=ACTIVE_RUN_STATUSES,
        status="succeeded",
        error=None,
        finished_at=utcnow(),
        log=f"Exécution réussie : {len(outputs)} image(s) enregistrée(s) dans la bibliothèque.",
    )
    if not finished:
        raise JobCancelled()
    delete_run_files(ctx.storage, run.owner_id, run.id)
    return {"run_id": str(run.id), "output_media_ids": outputs}
