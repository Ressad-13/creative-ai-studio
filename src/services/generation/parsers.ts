import {
  GENERATION_KINDS,
  GENERATION_STATUSES,
  type Generation,
  type GenerationCapabilities,
  type GenerationKind,
  type GenerationList,
} from "@/types/generation";

/**
 * Runtime validation of the generation API payloads (/api/v1/generations).
 * Each parser throws on an unexpected shape; the API client turns that into
 * an `invalid_response` error. Unknown kinds in the engine list are dropped
 * (a newer server may offer kinds this client does not know).
 */
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function invalid(what: string): never {
  throw new TypeError(`Réponse invalide : ${what}`);
}

const isKind = (value: unknown): value is GenerationKind => (GENERATION_KINDS as readonly unknown[]).includes(value);

function knownKinds(value: unknown, what: string): GenerationKind[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) invalid(what);
  return [...new Set(value.filter(isKind))];
}

/** GET /api/v1/generations/engines */
export function parseCapabilities(body: unknown): GenerationCapabilities {
  if (!isRecord(body) || !Array.isArray(body.engines)) invalid("generation capabilities");
  const engines = body.engines.map((engine: unknown) => {
    if (!isRecord(engine) || typeof engine.name !== "string") invalid("generation engine");
    return { name: engine.name, kinds: knownKinds(engine.kinds, "generation engine") };
  });
  return { available_kinds: knownKinds(body.available_kinds, "generation capabilities"), engines };
}

export function parseGeneration(body: unknown): Generation {
  if (
    !isRecord(body) ||
    !isNonEmptyString(body.id) ||
    !isKind(body.kind) ||
    typeof body.prompt !== "string" ||
    !isRecord(body.parameters) ||
    !Array.isArray(body.input_media_ids) ||
    !body.input_media_ids.every(isNonEmptyString) ||
    !(body.project_id === null || body.project_id === undefined || isNonEmptyString(body.project_id)) ||
    typeof body.engine !== "string" ||
    !(GENERATION_STATUSES as readonly unknown[]).includes(body.status) ||
    typeof body.progress !== "number" ||
    !Number.isFinite(body.progress) ||
    !(body.result_media_id === null || body.result_media_id === undefined || isNonEmptyString(body.result_media_id)) ||
    !(body.error === null || body.error === undefined || (isRecord(body.error) && typeof body.error.code === "string" && typeof body.error.message === "string")) ||
    !isNonEmptyString(body.job_id) ||
    !(body.batch_id === null || body.batch_id === undefined || isNonEmptyString(body.batch_id)) ||
    !isTimestamp(body.created_at) ||
    !isTimestamp(body.updated_at)
  ) {
    invalid("generation");
  }
  const error = body.error as { code: string; message: string } | null | undefined;
  return {
    id: body.id,
    kind: body.kind,
    prompt: body.prompt,
    parameters: body.parameters,
    input_media_ids: body.input_media_ids,
    project_id: (body.project_id as string | null | undefined) ?? null,
    engine: body.engine,
    status: body.status as Generation["status"],
    progress: Math.min(100, Math.max(0, Math.round(body.progress))),
    result_media_id: (body.result_media_id as string | null | undefined) ?? null,
    error: error ? { code: error.code, message: error.message } : null,
    job_id: body.job_id,
    batch_id: (body.batch_id as string | null | undefined) ?? null,
    created_at: body.created_at,
    updated_at: body.updated_at,
  };
}

export function parseGenerationList(body: unknown): GenerationList {
  if (
    !isRecord(body) ||
    !Array.isArray(body.items) ||
    !(body.next_cursor === null || body.next_cursor === undefined || isNonEmptyString(body.next_cursor))
  ) {
    invalid("generation list");
  }
  return { items: body.items.map(parseGeneration), next_cursor: (body.next_cursor as string | null | undefined) ?? null };
}

/** True while the job may still change (worth polling). */
export function isActiveGeneration(generation: Pick<Generation, "status">): boolean {
  return generation.status === "queued" || generation.status === "running";
}
