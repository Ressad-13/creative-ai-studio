import {
  ADJUST_KEYS,
  copyLayers,
  MAX_LAYERS,
  MAX_STROKE_POINTS,
  MAX_STROKES,
  newLayer,
  type PhotoEditState,
  type PhotoLayer,
  type PhotoLayerMask,
} from "./state";

/**
 * Adjustment layer operations (mirroring backend/app/services/projects_photo.py):
 * validation of their parameters, whether they apply to the current layers
 * and how they change them. Mask coordinates are normalized to the ORIGINAL
 * image, so a mask stays on its subject when the photo is cropped or turned.
 */
export type LayerOperationType =
  | "photo.layer_add"
  | "photo.layer_update"
  | "photo.layer_remove"
  | "photo.layer_move"
  | "photo.layer_mask"
  | "photo.mask_stroke";

export const LAYER_OPERATION_TYPES: readonly LayerOperationType[] = [
  "photo.layer_add",
  "photo.layer_update",
  "photo.layer_remove",
  "photo.layer_move",
  "photo.layer_mask",
  "photo.mask_stroke",
];

type Parameters = Record<string, unknown>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const inRange = (value: unknown, min: number, max: number) => isNumber(value) && value >= min && value <= max;
const isObject = (value: unknown): value is Parameters => typeof value === "object" && value !== null && !Array.isArray(value);

function unknownKeys(values: Parameters, allowed: readonly string[]): string[] {
  return Object.keys(values)
    .filter((key) => !allowed.includes(key))
    .map((key) => `Paramètre inconnu : ${key}.`);
}

function checkName(value: unknown): string | null {
  return typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 60 ? null : "name doit faire de 1 à 60 caractères.";
}

function checkLayerAdjust(value: unknown): string[] {
  if (!isObject(value) || Object.keys(value).length === 0) return ["adjust demande au moins un réglage."];
  const problems = unknownKeys(value, ADJUST_KEYS);
  for (const key of ADJUST_KEYS) {
    if (!(key in value)) continue;
    const [min, max] = key === "exposure" ? [-5, 5] : [-100, 100];
    if (!inRange(value[key], min, max)) problems.push(`adjust.${key} doit être compris entre ${min} et ${max}.`);
  }
  return problems;
}

/** Problems with the parameters of a layer operation (same rules as the backend); empty when valid. */
export function validateLayerOperation(type: LayerOperationType, parameters: Parameters): string[] {
  const p = parameters;
  const problems: string[] = [];
  if (typeof p.layer_id !== "string" || !UUID_PATTERN.test(p.layer_id)) problems.push("layer_id doit être un UUID.");
  switch (type) {
    case "photo.layer_add": {
      problems.push(...unknownKeys(p, ["layer_id", "name"]));
      const name = checkName(p.name);
      if (name) problems.push(name);
      break;
    }
    case "photo.layer_update": {
      problems.push(...unknownKeys(p, ["layer_id", "name", "visible", "opacity", "adjust"]));
      if (!["name", "visible", "opacity", "adjust"].some((key) => key in p)) problems.push("Au moins un champ parmi name, visible, opacity, adjust est obligatoire.");
      if ("name" in p) {
        const name = checkName(p.name);
        if (name) problems.push(name);
      }
      if ("visible" in p && typeof p.visible !== "boolean") problems.push("visible doit être vrai ou faux.");
      if ("opacity" in p && !inRange(p.opacity, 0, 1)) problems.push("opacity doit être compris entre 0 et 1.");
      if ("adjust" in p) problems.push(...checkLayerAdjust(p.adjust));
      break;
    }
    case "photo.layer_remove":
      problems.push(...unknownKeys(p, ["layer_id"]));
      break;
    case "photo.layer_move":
      problems.push(...unknownKeys(p, ["layer_id", "index"]));
      if (!Number.isInteger(p.index) || !inRange(p.index, 0, MAX_LAYERS - 1)) problems.push(`index doit être un nombre entier de 0 à ${MAX_LAYERS - 1}.`);
      break;
    case "photo.layer_mask": {
      problems.push(...unknownKeys(p, ["layer_id", "kind", "invert", "linear", "radial"]));
      if (!["full", "brush", "linear", "radial"].includes(p.kind as string)) problems.push("kind doit valoir full, brush, linear ou radial.");
      if ("invert" in p && typeof p.invert !== "boolean") problems.push("invert doit être vrai ou faux.");
      const linear = p.linear ?? null;
      const radial = p.radial ?? null;
      if ((p.kind === "linear") !== (linear !== null)) problems.push("linear est obligatoire pour le type linear, et seulement pour lui.");
      if ((p.kind === "radial") !== (radial !== null)) problems.push("radial est obligatoire pour le type radial, et seulement pour lui.");
      if (linear !== null) {
        if (!isObject(linear)) problems.push("linear doit être un objet.");
        else {
          problems.push(...unknownKeys(linear, ["x1", "y1", "x2", "y2"]));
          if (!["x1", "y1", "x2", "y2"].every((key) => inRange(linear[key], -1, 2))) problems.push("les coordonnées de linear doivent être comprises entre -1 et 2.");
          else if (Math.abs((linear.x1 as number) - (linear.x2 as number)) < 1e-6 && Math.abs((linear.y1 as number) - (linear.y2 as number)) < 1e-6) {
            problems.push("le début et la fin du dégradé doivent être différents.");
          }
        }
      }
      if (radial !== null) {
        if (!isObject(radial)) problems.push("radial doit être un objet.");
        else {
          problems.push(...unknownKeys(radial, ["cx", "cy", "rx", "ry", "feather"]));
          if (!inRange(radial.cx, -1, 2) || !inRange(radial.cy, -1, 2)) problems.push("le centre doit être compris entre -1 et 2.");
          for (const key of ["rx", "ry"]) if (!inRange(radial[key], 1e-9, 2)) problems.push(`radial.${key} doit être > 0 et au plus 2.`);
          if ("feather" in radial && !inRange(radial.feather, 0, 100)) problems.push("radial.feather doit être compris entre 0 et 100.");
        }
      }
      break;
    }
    case "photo.mask_stroke": {
      problems.push(...unknownKeys(p, ["layer_id", "mode", "size", "hardness", "flow", "points"]));
      if (p.mode !== "paint" && p.mode !== "erase") problems.push("mode doit valoir paint ou erase.");
      if (!inRange(p.size, 0.001, 0.5)) problems.push("size doit être compris entre 0.001 et 0.5.");
      if ("hardness" in p && !inRange(p.hardness, 0, 1)) problems.push("hardness doit être compris entre 0 et 1.");
      if ("flow" in p && !inRange(p.flow, 0.05, 1)) problems.push("flow doit être compris entre 0.05 et 1.");
      const points = p.points;
      if (!Array.isArray(points) || points.length < 1 || points.length > MAX_STROKE_POINTS) problems.push(`points doit contenir de 1 à ${MAX_STROKE_POINTS} points.`);
      else if (!points.every((point) => Array.isArray(point) && point.length === 2 && point.every((v) => inRange(v, 0, 1)))) {
        problems.push("points doit contenir des [x, y] compris entre 0 et 1.");
      }
      break;
    }
  }
  return problems;
}

/** Why the operation does not apply to these layers (the backend's 422 code), or null. */
export function layerProblem(layers: readonly PhotoLayer[], type: LayerOperationType, parameters: Parameters): string | null {
  if (type === "photo.layer_add") {
    if (layers.some((layer) => layer.id === parameters.layer_id)) return "layer_exists";
    return layers.length >= MAX_LAYERS ? "too_many_layers" : null;
  }
  const layer = layers.find((item) => item.id === parameters.layer_id);
  if (!layer) return "layer_not_found";
  if (type === "photo.mask_stroke") {
    if (layer.mask.kind !== "brush") return "mask_not_brush";
    if (layer.mask.strokes.length >= MAX_STROKES) return "too_many_strokes";
  }
  return null;
}

/** The state with the layer operation applied; unchanged when it does not apply. */
export function applyLayerOperation(state: PhotoEditState, type: LayerOperationType, parameters: Parameters): PhotoEditState {
  if (layerProblem(state.layers, type, parameters)) return state;
  const layers = copyLayers(state.layers);
  if (type === "photo.layer_add") {
    layers.push(newLayer(String(parameters.layer_id), String(parameters.name).trim()));
    return { ...state, layers };
  }
  const index = layers.findIndex((layer) => layer.id === parameters.layer_id);
  const layer = layers[index];
  switch (type) {
    case "photo.layer_update":
      if (typeof parameters.name === "string") layer.name = parameters.name.trim();
      if (typeof parameters.visible === "boolean") layer.visible = parameters.visible;
      if (typeof parameters.opacity === "number") layer.opacity = parameters.opacity;
      if (isObject(parameters.adjust)) layer.adjust = { ...layer.adjust, ...(parameters.adjust as Partial<PhotoLayer["adjust"]>) };
      break;
    case "photo.layer_remove":
      layers.splice(index, 1);
      break;
    case "photo.layer_move": {
      const [moved] = layers.splice(index, 1);
      layers.splice(Math.min(parameters.index as number, layers.length), 0, moved);
      break;
    }
    case "photo.layer_mask":
      layer.mask = {
        kind: parameters.kind as PhotoLayerMask["kind"],
        invert: parameters.invert === true,
        linear: isObject(parameters.linear) ? ({ ...parameters.linear } as PhotoLayerMask["linear"]) : null,
        radial: isObject(parameters.radial) ? ({ feather: 50, ...parameters.radial } as PhotoLayerMask["radial"]) : null,
        strokes: [],
      };
      break;
    case "photo.mask_stroke":
      layer.mask.strokes.push({
        mode: parameters.mode as "paint" | "erase",
        size: parameters.size as number,
        hardness: typeof parameters.hardness === "number" ? parameters.hardness : 0.5,
        flow: typeof parameters.flow === "number" ? parameters.flow : 1,
        points: (parameters.points as number[][]).map((point) => [point[0], point[1]]),
      });
      break;
  }
  return { ...state, layers };
}

const ROUND = 10_000;

/** Stroke points rounded to 1e-4 and clamped to the image, consecutive duplicates removed, at most the limit. */
export function normalizeStrokePoints(points: readonly (readonly number[])[]): number[][] {
  const result: number[][] = [];
  for (const point of points) {
    const x = Math.round(Math.min(1, Math.max(0, point[0])) * ROUND) / ROUND;
    const y = Math.round(Math.min(1, Math.max(0, point[1])) * ROUND) / ROUND;
    const last = result.at(-1);
    if (last && last[0] === x && last[1] === y) continue;
    result.push([x, y]);
  }
  if (result.length <= MAX_STROKE_POINTS) return result;
  // Keep the shape: take evenly spaced points, always the last one.
  const step = (result.length - 1) / (MAX_STROKE_POINTS - 1);
  return Array.from({ length: MAX_STROKE_POINTS }, (_, i) => result[Math.round(i * step)]);
}

export function describeLayerOperation(type: LayerOperationType, parameters: Parameters, layers?: readonly PhotoLayer[]): string {
  const name = typeof parameters.name === "string" ? parameters.name : layers?.find((layer) => layer.id === parameters.layer_id)?.name;
  const which = name ? ` “${name}”` : "";
  switch (type) {
    case "photo.layer_add":
      return `Calque ajouté${which}`;
    case "photo.layer_update": {
      const parts: string[] = [];
      if ("visible" in parameters) parts.push(parameters.visible ? "affiché" : "masqué");
      if (typeof parameters.opacity === "number") parts.push(`opacité ${Math.round(parameters.opacity * 100)} %`);
      if (isObject(parameters.adjust)) parts.push("réglé");
      if ("name" in parameters) parts.push("renommé");
      return `Calque${which} ${parts.join(", ")}`;
    }
    case "photo.layer_remove":
      return `Calque supprimé${which}`;
    case "photo.layer_move":
      return `Calque déplacé${which}`;
    case "photo.layer_mask":
      return `Masque du calque : ${String(parameters.kind)}${parameters.invert ? " (inversé)" : ""}`;
    case "photo.mask_stroke":
      return parameters.mode === "erase" ? "Masque gommé" : "Masque peint";
  }
}
