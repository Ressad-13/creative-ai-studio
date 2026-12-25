import type { GenerationKind, ImageGenerationCreate, ImageParameters } from "@/types/generation";

/**
 * Client-side validation of an image generation request with the backend's
 * rules (backend/app/schemas/generation.py): the server checks again and stays
 * the authority. The form works with text fields; `buildImageRequest` turns
 * them into the request body or field errors.
 */
export const PROMPT_MAX_LENGTH = 2000;
export const NEGATIVE_PROMPT_MAX_LENGTH = 1000;
export const IMAGE_SIZE_RANGE = { min: 64, max: 2048, multipleOf: 8 } as const;
export const STEPS_RANGE = { min: 1, max: 150 } as const;
export const SEED_RANGE = { min: 0, max: 2 ** 32 - 1 } as const;
export const GUIDANCE_RANGE = { min: 0, max: 30 } as const;
export const ASPECT_RATIOS = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export type SizeMode = "default" | "aspect_ratio" | "custom";

export interface ImageForm {
  kind: GenerationKind;
  prompt: string;
  negativePrompt: string;
  sizeMode: SizeMode;
  aspectRatio: AspectRatio;
  width: string;
  height: string;
  steps: string;
  seed: string;
  guidance: string;
}

export function emptyImageForm(): ImageForm {
  return {
    kind: "image",
    prompt: "",
    negativePrompt: "",
    sizeMode: "default",
    aspectRatio: "1:1",
    width: "1024",
    height: "1024",
    steps: "",
    seed: "",
    guidance: "",
  };
}

export type ImageFormField = "kind" | "prompt" | "negative_prompt" | "aspect_ratio" | "width" | "height" | "steps" | "seed" | "guidance_scale";

export type BuildResult =
  | { ok: true; request: ImageGenerationCreate }
  | { ok: false; errors: Partial<Record<ImageFormField, string>> };

/** Python's str.strip() whitespace is close enough to JavaScript's trim() for prompts. */
function stripped(value: string): string {
  return value.trim();
}

const INTEGER = /^[+]?\d+$/;
const DECIMAL = /^[+]?(\d+(\.\d*)?|\.\d+)$/;

function parseInteger(text: string): number | null {
  const value = text.trim();
  return INTEGER.test(value) ? Number(value) : null;
}

function parseDecimal(text: string): number | null {
  const value = text.trim();
  return DECIMAL.test(value) ? Number(value) : null;
}

function sizeError(label: string, value: number | null): string | null {
  const { min, max, multipleOf } = IMAGE_SIZE_RANGE;
  if (value === null) return `${label} doit être un nombre entier de pixels.`;
  if (value < min || value > max) return `${label} doit être entre ${min} et ${max} pixels.`;
  if (value % multipleOf !== 0) return `${label} doit être un multiple de ${multipleOf}.`;
  return null;
}

/** Characters as the server counts them (code points, not UTF-16 units). */
export function promptLength(text: string): number {
  return [...stripped(text)].length;
}

/**
 * Validates the form for `availableKinds` (from GET /generations/engines) and
 * builds the POST /api/v1/generations body. Optional fields left empty are
 * omitted (the engine's defaults apply).
 */
export function buildImageRequest(form: ImageForm, availableKinds: readonly GenerationKind[], projectId?: string | null): BuildResult {
  const errors: Partial<Record<ImageFormField, string>> = {};
  if (form.kind !== "image") errors.kind = "Cette page ne génère que des images.";
  else if (!availableKinds.includes("image")) errors.kind = "La génération d'images n'est pas disponible sur ce serveur.";

  const prompt = stripped(form.prompt);
  const promptChars = [...prompt].length;
  if (promptChars === 0) errors.prompt = "Décris l'image à générer.";
  else if (promptChars > PROMPT_MAX_LENGTH) errors.prompt = `La description fait au maximum ${PROMPT_MAX_LENGTH} caractères (actuellement ${promptChars}).`;

  const parameters: ImageParameters = {};
  const negative = stripped(form.negativePrompt);
  if (negative) {
    const chars = [...negative].length;
    if (chars > NEGATIVE_PROMPT_MAX_LENGTH) errors.negative_prompt = `Le texte « À éviter » fait au maximum ${NEGATIVE_PROMPT_MAX_LENGTH} caractères (actuellement ${chars}).`;
    else parameters.negative_prompt = negative;
  }

  if (form.sizeMode === "aspect_ratio") {
    if (!(ASPECT_RATIOS as readonly string[]).includes(form.aspectRatio)) errors.aspect_ratio = "Choisis un des formats proposés.";
    else parameters.aspect_ratio = form.aspectRatio;
  } else if (form.sizeMode === "custom") {
    const width = parseInteger(form.width);
    const height = parseInteger(form.height);
    const widthError = sizeError("Largeur", width);
    const heightError = sizeError("Hauteur", height);
    if (widthError) errors.width = widthError;
    if (heightError) errors.height = heightError;
    if (!widthError && !heightError) {
      parameters.width = width;
      parameters.height = height;
    }
  }

  if (form.steps.trim() !== "") {
    const steps = parseInteger(form.steps);
    if (steps === null || steps < STEPS_RANGE.min || steps > STEPS_RANGE.max) {
      errors.steps = `Les étapes doivent être un nombre entier de ${STEPS_RANGE.min} à ${STEPS_RANGE.max}.`;
    } else parameters.steps = steps;
  }
  if (form.seed.trim() !== "") {
    const seed = parseInteger(form.seed);
    if (seed === null || seed < SEED_RANGE.min || seed > SEED_RANGE.max) {
      errors.seed = `La graine doit être un nombre entier de ${SEED_RANGE.min} à ${SEED_RANGE.max}.`;
    } else parameters.seed = seed;
  }
  if (form.guidance.trim() !== "") {
    const guidance = parseDecimal(form.guidance);
    if (guidance === null || guidance < GUIDANCE_RANGE.min || guidance > GUIDANCE_RANGE.max) {
      errors.guidance_scale = `Le guidage doit être un nombre de ${GUIDANCE_RANGE.min} à ${GUIDANCE_RANGE.max}.`;
    } else parameters.guidance_scale = guidance;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: {
      kind: "image",
      prompt,
      parameters,
      ...(projectId ? { project_id: projectId } : {}),
    },
  };
}

/** Maps a 422 detail location of the API (["body", "parameters", "width"]) to a form field. */
export function fieldOfLocation(location: readonly (string | number)[]): ImageFormField | null {
  const names = location.filter((part): part is string => typeof part === "string" && part !== "body" && part !== "image");
  const known: readonly ImageFormField[] = ["kind", "prompt", "negative_prompt", "aspect_ratio", "width", "height", "steps", "seed", "guidance_scale"];
  for (let index = names.length - 1; index >= 0; index -= 1) {
    const name = names[index] as ImageFormField;
    if (known.includes(name)) return name;
  }
  return null;
}

export const MAX_INPUT_IMAGES = 4;
export const MAX_STYLE_REFERENCES = 2;
export const MAX_BATCH = 4;
export const STRENGTH_RANGE = { min: 0.05, max: 1 } as const;

export interface StudioOptions {
  /** Reference image for image-to-image (the first is the init image). */
  referenceIds: readonly string[];
  /** Style references (only providers declaring style_reference accept them). */
  styleIds: readonly string[];
  /** Preferred provider, or "auto" for the server's order. */
  provider: string;
  /** Image-to-image strength as typed ("" for the provider default). */
  strength: string;
}

export type StudioOptionsResult = { ok: true; request: ImageGenerationCreate } | { ok: false; error: string };

/** Adds the studio options (references, style, provider, strength) to a built request. */
export function applyStudioOptions(request: ImageGenerationCreate, options: StudioOptions): StudioOptionsResult {
  const references = [...new Set(options.referenceIds)];
  const styles = [...new Set(options.styleIds)].filter((id) => !references.includes(id));
  if (styles.length > MAX_STYLE_REFERENCES) return { ok: false, error: `${MAX_STYLE_REFERENCES} références de style au maximum.` };
  if (references.length + styles.length > MAX_INPUT_IMAGES) return { ok: false, error: `${MAX_INPUT_IMAGES} images au total au maximum.` };
  const parameters: ImageParameters = { ...(request.parameters ?? {}) };
  if (options.strength.trim() !== "") {
    const strength = parseDecimal(options.strength);
    if (strength === null || strength < STRENGTH_RANGE.min || strength > STRENGTH_RANGE.max) {
      return { ok: false, error: `La force doit être un nombre de ${STRENGTH_RANGE.min} à ${STRENGTH_RANGE.max}.` };
    }
    if (references.length > 0) parameters.strength = strength;
  }
  return {
    ok: true,
    request: {
      ...request,
      parameters,
      ...(references.length ? { input_media_ids: references } : {}),
      ...(styles.length ? { style_reference_ids: styles } : {}),
      ...(options.provider && options.provider !== "auto" ? { provider: options.provider } : {}),
    },
  };
}

/** The form fields of a saved preset's parameters (unknown keys are ignored). */
export function formFromPreset(prompt: string, parameters: Record<string, unknown>): ImageForm {
  const form = { ...emptyImageForm(), prompt };
  const text = (value: unknown) => (typeof value === "number" ? String(value) : "");
  if (typeof parameters.negative_prompt === "string") form.negativePrompt = parameters.negative_prompt;
  if (typeof parameters.aspect_ratio === "string" && (ASPECT_RATIOS as readonly string[]).includes(parameters.aspect_ratio)) {
    form.sizeMode = "aspect_ratio";
    form.aspectRatio = parameters.aspect_ratio as AspectRatio;
  } else if (typeof parameters.width === "number" && typeof parameters.height === "number") {
    form.sizeMode = "custom";
    form.width = String(parameters.width);
    form.height = String(parameters.height);
  }
  form.steps = text(parameters.steps);
  form.seed = text(parameters.seed);
  form.guidance = text(parameters.guidance_scale);
  return form;
}
