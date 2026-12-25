import { isApiError, type RequestOptions, type ApiResult } from "@/services/api/client";
import { withRateLimitRetry, type WaitFn } from "@/services/api/rate-limit";
import type { components } from "@/types/api.generated";
import { parseGeneration } from "./parsers";

/**
 * AI Generation Studio client: the server's providers (multi-model registry),
 * the user's quota, batches of variations and saved presets
 * (backend/app/api/routes/generation.py and generation_presets.py). Statuses
 * are those the API reports; nothing is estimated or simulated.
 */
type Schemas = components["schemas"];
export type GenerationProvider = Schemas["GenerationProvider"];
export type GenerationProviders = Schemas["GenerationProviders"];
export type ProviderCapability = GenerationProvider["capabilities"][number];
export type ProviderStatus = GenerationProvider["status"];
export type GenerationBatch = Schemas["GenerationBatch"];
export type GenerationBatchCreate = Schemas["GenerationBatchCreate"];
export type GenerationPreset = Schemas["GenerationPreset"];
export type GenerationPresetCreate = Schemas["GenerationPresetCreate"];

export interface StudioRequester {
  authorizedRequest<T = undefined>(path: string, options?: RequestOptions<T>): Promise<ApiResult<T>>;
}

export const studioPaths = {
  providers: "/api/v1/generations/providers",
  batch: "/api/v1/generations/batch",
  presets: "/api/v1/generation-presets",
  preset: (id: string) => `/api/v1/generation-presets/${encodeURIComponent(id)}`,
} as const;

const CAPABILITIES: readonly ProviderCapability[] = ["text_to_image", "image_to_image", "style_reference", "video", "text"];
const STATUSES: readonly ProviderStatus[] = ["not_configured", "misconfigured", "unreachable", "available"];

type UnknownRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is UnknownRecord => typeof value === "object" && value !== null && !Array.isArray(value);
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const nullableNumber = (value: unknown): value is number | null | undefined => value === null || value === undefined || (typeof value === "number" && Number.isFinite(value));

function invalid(what: string): never {
  throw new TypeError(`Réponse invalide : ${what}`);
}

export function parseProvider(body: unknown): GenerationProvider {
  if (
    !isRecord(body) ||
    typeof body.name !== "string" ||
    typeof body.label !== "string" ||
    (body.location !== "local" && body.location !== "remote") ||
    !isStringArray(body.capabilities) ||
    !(STATUSES as readonly unknown[]).includes(body.status) ||
    typeof body.message !== "string" ||
    !nullableNumber(body.quality) ||
    !nullableNumber(body.cost) ||
    !isStringArray(body.setup)
  ) {
    invalid("generation provider");
  }
  return {
    name: body.name,
    label: body.label,
    location: body.location as GenerationProvider["location"],
    // Capabilities unknown to this client (newer server) are dropped.
    capabilities: body.capabilities.filter((item): item is ProviderCapability => (CAPABILITIES as readonly string[]).includes(item)),
    status: body.status as ProviderStatus,
    message: body.message,
    quality: (body.quality as number | null | undefined) ?? null,
    cost: (body.cost as number | null | undefined) ?? null,
    setup: body.setup,
    note: typeof body.note === "string" ? body.note : "",
  };
}

export function parseProviders(body: unknown): GenerationProviders {
  if (!isRecord(body) || !Array.isArray(body.providers) || !isRecord(body.quota)) invalid("generation providers");
  const quota = body.quota;
  if (typeof quota.used !== "number" || !nullableNumber(quota.limit) || !nullableNumber(quota.remaining)) invalid("generation quota");
  return {
    providers: body.providers.map(parseProvider),
    selection: body.selection === "quality" ? "quality" : "cost",
    order: isStringArray(body.order) ? body.order : [],
    quota: { limit: (quota.limit as number | null | undefined) ?? null, used: quota.used, remaining: (quota.remaining as number | null | undefined) ?? null },
  };
}

export function parsePreset(body: unknown): GenerationPreset {
  if (
    !isRecord(body) ||
    typeof body.id !== "string" ||
    typeof body.name !== "string" ||
    (body.kind !== "image" && body.kind !== "video") ||
    typeof body.prompt !== "string" ||
    !isRecord(body.parameters) ||
    typeof body.created_at !== "string" ||
    typeof body.updated_at !== "string"
  ) {
    invalid("generation preset");
  }
  return {
    id: body.id,
    name: body.name,
    kind: body.kind,
    prompt: body.prompt,
    parameters: body.parameters,
    created_at: body.created_at,
    updated_at: body.updated_at,
  };
}

export function parsePresetList(body: unknown): GenerationPreset[] {
  if (!isRecord(body) || !Array.isArray(body.items)) invalid("generation preset list");
  return body.items.map(parsePreset);
}

export function parseBatch(body: unknown): GenerationBatch {
  if (!isRecord(body) || typeof body.batch_id !== "string" || !Array.isArray(body.items)) invalid("generation batch");
  return { batch_id: body.batch_id, items: body.items.map(parseGeneration) };
}

/** Image providers usable now (configured and answering). */
export function usableImageProviders(providers: readonly GenerationProvider[]): GenerationProvider[] {
  return providers.filter((item) => item.status === "available" && (item.capabilities.includes("text_to_image") || item.capabilities.includes("image_to_image")));
}

export function hasCapability(providers: readonly GenerationProvider[], capability: ProviderCapability): boolean {
  return providers.some((item) => item.status === "available" && item.capabilities.includes(capability));
}

/** Human description of a declared cost (never a guess). */
export function describeCost(provider: Pick<GenerationProvider, "cost" | "location">): string {
  if (provider.cost === 0) return "Gratuit (tourne sur ton serveur)";
  if (provider.cost === null) return provider.location === "remote" ? "Coût non annoncé : peut être facturé au propriétaire du serveur" : "Coût non annoncé";
  return `Coût annoncé : ${provider.cost} par demande`;
}

export function createStudioService(requester: StudioRequester, options: { wait?: WaitFn } = {}) {
  const read = <T>(path: string, parse: (body: unknown) => T, signal?: AbortSignal) =>
    withRateLimitRetry(async () => (await requester.authorizedRequest(path, { parse, signal })).data, { signal, wait: options.wait });
  return {
    providers(signal?: AbortSignal): Promise<GenerationProviders> {
      return read(studioPaths.providers, parseProviders, signal);
    },
    async batch(body: GenerationBatchCreate): Promise<GenerationBatch> {
      return (await requester.authorizedRequest(studioPaths.batch, { method: "POST", body, parse: parseBatch })).data;
    },
    presets(signal?: AbortSignal): Promise<GenerationPreset[]> {
      return read(studioPaths.presets, parsePresetList, signal);
    },
    async savePreset(body: GenerationPresetCreate): Promise<GenerationPreset> {
      return (await requester.authorizedRequest(studioPaths.presets, { method: "POST", body, parse: parsePreset })).data;
    },
    async deletePreset(id: string): Promise<void> {
      await requester.authorizedRequest(studioPaths.preset(id), { method: "DELETE" });
    },
  };
}

export type StudioService = ReturnType<typeof createStudioService>;

/** Message for a preset failure (raw server errors are never shown). */
export function describePresetError(error: unknown): string {
  if (!isApiError(error)) return "Un problème est survenu dans l'app. Recharge la page et réessaie.";
  if (error.code === "preset_name_taken") return "Tu as déjà un préréglage avec ce nom.";
  if (error.code === "preset_limit_reached") return "Tu as atteint le nombre maximum de préréglages. Supprimes-en un d'abord.";
  if (error.kind === "network") return "Impossible de joindre le serveur. Vérifie ta connexion et réessaie.";
  if (error.status === 422) return "Le préréglage n'a pas été accepté. Vérifie ses valeurs.";
  return "Le préréglage n'a pas pu être enregistré. Réessaie.";
}
