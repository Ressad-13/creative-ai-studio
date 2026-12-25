"""ComfyUI adapter (local HTTP API).

Enabled by ``GENERATION_COMFYUI_URL`` (for example http://127.0.0.1:8188) together
with either ``GENERATION_COMFYUI_CHECKPOINT`` (a checkpoint file name known to that
server, used by the built-in Stable Diffusion workflows) or
``GENERATION_COMFYUI_WORKFLOW`` (path of the owner's own workflow exported in API
format). Custom workflows use placeholders replaced before queueing: ``{{prompt}}``,
``{{negative_prompt}}``, ``{{seed}}``, ``{{steps}}``, ``{{cfg}}``, ``{{width}}``,
``{{height}}``, ``{{strength}}``, ``{{input_image}}`` and ``{{style_image}}``. A
workflow file containing ``{{style_image}}`` declares the style-reference capability.

The prompt is queued with ``POST /prompt`` and its result read from
``/history/<id>`` and ``/view``. ComfyUI reports step progress only over WebSocket,
so no intermediate progress is reported (never estimated). Cancelling calls
``/interrupt`` and removes the prompt from the queue.
"""

from __future__ import annotations

import copy
import json
import secrets
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any

from app.services.generation_engines import EngineContext, GenerationOutput, GenerationTask
from app.services.generation_provider_http import (
    ProviderError,
    check_base_url,
    multipart,
    request,
    request_json,
)
from app.services.generation_providers import (
    Capability,
    Provider,
    ProviderSettings,
    ProviderSpec,
    image_content_type,
    measure_image,
    register_provider,
    target_size,
)

POLL_INTERVAL_SECONDS = 1.0
DEFAULT_STEPS = 25
DEFAULT_CFG = 7.0


def builtin_workflow(img2img: bool) -> dict[str, Any]:
    """Standard Stable Diffusion graph (API format) with placeholders."""
    graph: dict[str, Any] = {
        "3": {
            "class_type": "KSampler",
            "inputs": {
                "seed": "{{seed}}",
                "steps": "{{steps}}",
                "cfg": "{{cfg}}",
                "sampler_name": "euler",
                "scheduler": "normal",
                "denoise": "{{strength}}" if img2img else 1.0,
                "model": ["4", 0],
                "positive": ["6", 0],
                "negative": ["7", 0],
                "latent_image": ["11", 0] if img2img else ["5", 0],
            },
        },
        "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "{{checkpoint}}"}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{prompt}}", "clip": ["4", 1]}},
        "7": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": "{{negative_prompt}}", "clip": ["4", 1]},
        },
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
        "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "cas", "images": ["8", 0]}},
    }
    if img2img:
        graph["10"] = {"class_type": "LoadImage", "inputs": {"image": "{{input_image}}"}}
        graph["11"] = {"class_type": "VAEEncode", "inputs": {"pixels": ["10", 0], "vae": ["4", 2]}}
    else:
        graph["5"] = {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": "{{width}}", "height": "{{height}}", "batch_size": 1},
        }
    return graph


def fill(node: Any, values: dict[str, Any]) -> Any:
    """Replace placeholders: an exact ``{{name}}`` keeps the value's type."""
    if isinstance(node, dict):
        return {key: fill(value, values) for key, value in node.items()}
    if isinstance(node, list):
        return [fill(value, values) for value in node]
    if isinstance(node, str):
        for name, value in values.items():
            token = "{{" + name + "}}"
            if node == token:
                return value
            if token in node:
                node = node.replace(token, str(value))
    return node


def _load_workflow(path: str) -> dict[str, Any]:
    try:
        graph = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ValueError(
            f"Le fichier de workflow ComfyUI {path} ne peut pas être lu comme du JSON."
        ) from error
    if not isinstance(graph, dict) or not graph:
        raise ValueError(f"Le fichier de workflow ComfyUI {path} n'est pas au format API.")
    return graph


class ComfyUIProvider(Provider):
    name = "comfyui"
    label = "ComfyUI (local)"
    location = "local"
    cost = 0.0

    def __init__(
        self,
        url: str,
        *,
        checkpoint: str,
        txt2img: dict[str, Any] | None,
        img2img: dict[str, Any] | None,
        quality: int,
        timeout: float,
        base_size: int,
    ) -> None:
        self.url = url
        self.checkpoint = checkpoint
        self.txt2img = txt2img
        self.img2img = img2img
        self.quality = quality
        self.timeout = timeout
        self.base_size = base_size
        caps = set()
        if txt2img is not None:
            caps.add(Capability.TEXT_TO_IMAGE)
        if img2img is not None:
            caps.add(Capability.IMAGE_TO_IMAGE)
            if "{{style_image}}" in json.dumps(img2img):
                caps.add(Capability.STYLE_REFERENCE)
        self.capabilities = frozenset(caps)

    def probe(self, timeout: float) -> None:
        request_json("GET", f"{self.url}/system_stats", timeout=timeout)

    def _upload(self, data: bytes, content_type: str) -> str:
        extension = {"image/jpeg": "jpg", "image/webp": "webp"}.get(content_type, "png")
        body, header = multipart(
            {"overwrite": "true", "type": "input"},
            {"image": (f"cas-{uuid.uuid4().hex}.{extension}", content_type, data)},
        )
        answer = request_json(
            "POST",
            f"{self.url}/upload/image",
            data=body,
            headers={"Content-Type": header},
            timeout=60,
        )
        if not isinstance(answer, dict) or not isinstance(answer.get("name"), str):
            raise ProviderError(
                "provider_invalid_response", "ComfyUI n'a pas accepté l'image d'entrée."
            )
        subfolder = answer.get("subfolder") or ""
        return f"{subfolder}/{answer['name']}" if subfolder else answer["name"]

    def _values(self, task: GenerationTask) -> dict[str, Any]:
        p = task.parameters
        width, height = target_size(p, self.base_size) or (self.base_size, self.base_size)
        values: dict[str, Any] = {
            "prompt": task.prompt,
            "negative_prompt": p.get("negative_prompt", ""),
            "seed": p.get("seed", secrets.randbelow(2**32)),
            "steps": p.get("steps", DEFAULT_STEPS),
            "cfg": p.get("guidance_scale", DEFAULT_CFG),
            "width": width,
            "height": height,
            "strength": p.get("strength", 0.6),
            "checkpoint": self.checkpoint,
        }
        style_count = int(p.get("style_reference_count", 0) or 0)
        init_inputs = task.inputs[: len(task.inputs) - style_count] if style_count else task.inputs
        style_inputs = task.inputs[len(task.inputs) - style_count :] if style_count else []
        for key, inputs in (("input_image", init_inputs), ("style_image", style_inputs)):
            if inputs:
                with inputs[0].open() as handle:
                    values[key] = self._upload(handle.read(), inputs[0].content_type)
        return values

    def _cancel(self, prompt_id: str) -> None:
        for path, body in (("/queue", {"delete": [prompt_id]}), ("/interrupt", {})):
            try:
                request("POST", f"{self.url}{path}", json_body=body, timeout=5)
            except ProviderError:
                pass

    def generate(self, task: GenerationTask, context: EngineContext) -> GenerationOutput:
        style = int(task.parameters.get("style_reference_count", 0) or 0)
        template = self.img2img if len(task.inputs) > style else self.txt2img
        if template is None:
            raise ProviderError(
                "capability_unsupported", "ComfyUI n'a pas de workflow pour cette demande."
            )
        graph = fill(copy.deepcopy(template), self._values(task))
        answer = request_json(
            "POST",
            f"{self.url}/prompt",
            json_body={"prompt": graph, "client_id": f"cas-{task.generation_id}"},
            timeout=60,
        )
        prompt_id = answer.get("prompt_id") if isinstance(answer, dict) else None
        if not isinstance(prompt_id, str):
            raise ProviderError(
                "provider_invalid_response", ("ComfyUI n'a pas mis la demande en file.")
            )
        deadline = time.monotonic() + self.timeout
        try:
            while True:
                context.check_cancelled()
                history = request_json("GET", f"{self.url}/history/{prompt_id}", timeout=30)
                entry = history.get(prompt_id) if isinstance(history, dict) else None
                if isinstance(entry, dict):
                    status = entry.get("status") or {}
                    if isinstance(status, dict) and status.get("status_str") == "error":
                        raise ProviderError(
                            "provider_failed", "ComfyUI a signalé une erreur pour cette demande."
                        )
                    image = _first_image(entry.get("outputs"))
                    if image is not None:
                        break
                    if isinstance(status, dict) and status.get("completed"):
                        raise ProviderError(
                            "provider_invalid_response", "ComfyUI n'a produit aucune image."
                        )
                if time.monotonic() > deadline:
                    raise ProviderError(
                        "provider_timeout", "ComfyUI n'a pas fini à temps.", retryable=True
                    )
                time.sleep(POLL_INTERVAL_SECONDS)
        except BaseException:
            self._cancel(prompt_id)
            raise
        query = urllib.parse.urlencode(
            {
                "filename": image["filename"],
                "subfolder": image.get("subfolder", ""),
                "type": image.get("type", "output"),
            }
        )
        data = request("GET", f"{self.url}/view?{query}", timeout=60)
        width, height = measure_image(data)
        context.progress(100)
        return GenerationOutput(
            data=data, content_type=image_content_type(data), width=width, height=height
        )


def _first_image(outputs: Any) -> dict[str, Any] | None:
    if not isinstance(outputs, dict):
        return None
    found = []
    for node in outputs.values():
        images = node.get("images") if isinstance(node, dict) else None
        for image in images or []:
            if isinstance(image, dict) and isinstance(image.get("filename"), str):
                found.append(image)
    found.sort(key=lambda image: image.get("type") != "output")
    return found[0] if found else None


def build(settings: ProviderSettings) -> ComfyUIProvider | None:
    if not settings.generation_comfyui_url.strip():
        return None
    url = check_base_url(settings.generation_comfyui_url)
    checkpoint = settings.generation_comfyui_checkpoint.strip()
    txt2img = (
        _load_workflow(settings.generation_comfyui_workflow)
        if settings.generation_comfyui_workflow
        else None
    )
    img2img = (
        _load_workflow(settings.generation_comfyui_img2img_workflow)
        if settings.generation_comfyui_img2img_workflow
        else None
    )
    if checkpoint:
        txt2img = txt2img or builtin_workflow(img2img=False)
        img2img = img2img or builtin_workflow(img2img=True)
    if txt2img is None and img2img is None:
        raise ValueError(
            "Définis GENERATION_COMFYUI_CHECKPOINT (un checkpoint de ce serveur) ou "
            "GENERATION_COMFYUI_WORKFLOW (un fichier de workflow au format API)."
        )
    return ComfyUIProvider(
        url,
        checkpoint=checkpoint,
        txt2img=txt2img,
        img2img=img2img,
        quality=settings.generation_comfyui_quality,
        timeout=settings.generation_comfyui_timeout_seconds,
        base_size=settings.generation_base_size,
    )


register_provider(
    ProviderSpec(
        name=ComfyUIProvider.name,
        label=ComfyUIProvider.label,
        location="local",
        capabilities=frozenset({Capability.TEXT_TO_IMAGE, Capability.IMAGE_TO_IMAGE}),
        setup=("GENERATION_COMFYUI_URL", "GENERATION_COMFYUI_CHECKPOINT"),
        build=build,
        note=(
            "Lance ComfyUI en local, puis définis GENERATION_COMFYUI_URL=http://127.0.0.1:8188 et "
            "GENERATION_COMFYUI_CHECKPOINT=<un fichier checkpoint de ce serveur>, ou fais pointer "
            "GENERATION_COMFYUI_WORKFLOW vers ton propre workflow au format API."
        ),
    )
)
