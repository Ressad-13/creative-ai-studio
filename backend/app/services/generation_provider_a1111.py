"""AUTOMATIC1111 / SD WebUI adapter (local HTTP API, started with ``--api``).

Enabled only by ``GENERATION_A1111_URL`` (for example http://127.0.0.1:7860).
Text-to-image via ``/sdapi/v1/txt2img``, image-to-image via ``/sdapi/v1/img2img``
(the first input image is the init image). Progress is the server's own
``/sdapi/v1/progress``, read while the request runs; cancelling the job calls
``/sdapi/v1/interrupt``.
"""

from __future__ import annotations

import base64
import binascii
import threading
from typing import Any

from app.services.generation_engines import EngineContext, GenerationOutput, GenerationTask
from app.services.generation_provider_http import ProviderError, check_base_url, request_json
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

PROGRESS_INTERVAL_SECONDS = 1.0


class A1111Provider(Provider):
    name = "a1111"
    label = "AUTOMATIC1111 / SD WebUI (local)"
    location = "local"
    cost = 0.0
    capabilities = frozenset({Capability.TEXT_TO_IMAGE, Capability.IMAGE_TO_IMAGE})

    def __init__(self, url: str, quality: int, timeout: float, base_size: int) -> None:
        self.url = url
        self.quality = quality
        self.timeout = timeout
        self.base_size = base_size

    def probe(self, timeout: float) -> None:
        request_json(
            "GET", f"{self.url}/sdapi/v1/progress?skip_current_image=true", timeout=timeout
        )

    def _payload(self, task: GenerationTask) -> tuple[str, dict[str, Any]]:
        p = task.parameters
        payload: dict[str, Any] = {
            "prompt": task.prompt,
            "negative_prompt": p.get("negative_prompt", ""),
            "seed": p.get("seed", -1),
            "batch_size": 1,
            "n_iter": 1,
            "send_images": True,
            "save_images": False,
        }
        if "steps" in p:
            payload["steps"] = p["steps"]
        if "guidance_scale" in p:
            payload["cfg_scale"] = p["guidance_scale"]
        size = target_size(p, self.base_size)
        if size is not None:
            payload["width"], payload["height"] = size
        if task.inputs:
            with task.inputs[0].open() as handle:
                payload["init_images"] = [base64.b64encode(handle.read()).decode()]
            payload["denoising_strength"] = p.get("strength", 0.6)
            return "img2img", payload
        return "txt2img", payload

    def generate(self, task: GenerationTask, context: EngineContext) -> GenerationOutput:
        endpoint, payload = self._payload(task)
        result: dict[str, Any] = {}

        def run() -> None:
            try:
                result["body"] = request_json(
                    "POST",
                    f"{self.url}/sdapi/v1/{endpoint}",
                    json_body=payload,
                    timeout=self.timeout,
                )
            except ProviderError as error:
                result["error"] = error

        worker = threading.Thread(target=run, daemon=True)
        worker.start()
        try:
            while worker.is_alive():
                worker.join(PROGRESS_INTERVAL_SECONDS)
                if not worker.is_alive():
                    break
                try:
                    state = request_json(
                        "GET", f"{self.url}/sdapi/v1/progress?skip_current_image=true", timeout=5
                    )
                    value = float(state.get("progress", 0)) if isinstance(state, dict) else 0.0
                except (ProviderError, TypeError, ValueError):
                    value = 0.0
                # Raises when the job was cancelled.
                context.progress(max(0, min(99, int(value * 100))))
        except BaseException:
            try:
                request_json("POST", f"{self.url}/sdapi/v1/interrupt", timeout=5)
            except ProviderError:
                pass
            raise
        if "error" in result:
            raise result["error"]
        body = result.get("body")
        images = body.get("images") if isinstance(body, dict) else None
        if not isinstance(images, list) or not images or not isinstance(images[0], str):
            raise ProviderError(
                "provider_invalid_response", "Le serveur SD WebUI n'a renvoyé aucune image."
            )
        try:
            data = base64.b64decode(images[0].split(",", 1)[-1], validate=True)
        except (binascii.Error, ValueError) as error:
            raise ProviderError(
                "provider_invalid_response", "L'image n'est pas un base64 valide."
            ) from error
        width, height = measure_image(data)
        context.progress(100)
        return GenerationOutput(
            data=data, content_type=image_content_type(data), width=width, height=height
        )


def build(settings: ProviderSettings) -> A1111Provider | None:
    if not settings.generation_a1111_url.strip():
        return None
    return A1111Provider(
        check_base_url(settings.generation_a1111_url),
        settings.generation_a1111_quality,
        settings.generation_a1111_timeout_seconds,
        settings.generation_base_size,
    )


register_provider(
    ProviderSpec(
        name=A1111Provider.name,
        label=A1111Provider.label,
        location="local",
        capabilities=A1111Provider.capabilities,
        setup=("GENERATION_A1111_URL",),
        build=build,
        note="Lance SD WebUI avec --api, puis définis GENERATION_A1111_URL=http://127.0.0.1:7860.",
    )
)
