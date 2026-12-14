# ai-generation-director: multi-model layer, AI Generation Studio, AI Creative Director

Branch: claude/ai-generation-director
Features: GEN (multi-provider layer, studio), AI assistant (Creative Director).

## Changes
- Provider registry (backend/app/services/generation_providers.py): capabilities text_to_image,
  image_to_image, style_reference, video, text; states not_configured / misconfigured / unreachable /
  available; selection by GENERATION_PROVIDER_ORDER or GENERATION_SELECTION (cost|quality); ordered
  fallback on connection or retryable errors; per-user quotas (GENERATION_QUOTA_PER_DAY,
  ASSISTANT_QUOTA_PER_DAY). Used by get_engine when GENERATION_ENGINE is not set.
- Real HTTP adapters, all off by default and enabled only by server environment variables:
  AUTOMATIC1111 (GENERATION_A1111_URL), ComfyUI (GENERATION_COMFYUI_URL + _CHECKPOINT or _WORKFLOW),
  Ollama (ASSISTANT_OLLAMA_URL + _MODEL), OpenAI-compatible (GENERATION_OPENAI_ENABLED=true + URL +
  key + models). Tests use fake local HTTP servers only (backend/tests/test_generation_fakes.py).
- API: GET /api/v1/generations/providers, POST /api/v1/generations/batch (1-4 variations, seeds
  recorded), `provider`, `style_reference_ids`, `parameters.strength`, `batch_id` on generations;
  /api/v1/generation-presets CRUD; /api/v1/assistant (status, conversations, messages, confirm or
  reject proposed actions). Migration 0006_generation_studio (down_revision 0005_workflows).
- Web: /image-generation becomes the AI Generation Studio (providers panel, honest setup screen,
  variations, model choice, reference images, presets, gallery and reuse); new /ai-assistant route.
