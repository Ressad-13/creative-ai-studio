import { HISTORY_REVERT_TYPE, PROJECT_NAME_MAX_LENGTH, type ProjectKind, type ProjectOperation } from "@/types/projects";

export const kindLabels: Record<ProjectKind, string> = {
  photo: "Photo",
  video: "Vidéo",
  audio: "Audio",
  mixed: "Médias mixtes",
};

const dateFormat = new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeStyle: "short" });

/** Date and time in the user's time zone, e.g. "Dec 6, 2026, 10:30 AM". */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

/** Readable label of an operation type; history reverts name their target state. */
export function describeOperation(operation: Pick<ProjectOperation, "type" | "parameters">): string {
  if (operation.type === HISTORY_REVERT_TYPE) {
    const target = operation.parameters.to_sequence;
    return typeof target === "number" ? `Historique : retour à l'état n° ${target}` : "History: revert";
  }
  return operation.type;
}

/** Client-side check matching the API policy (1 to 200 characters, trimmed). */
export function validateProjectName(value: string, label = "un nom de projet"): string | null {
  const trimmed = value.trim();
  if (trimmed === "") return `Saisis ${label}.`;
  if ([...trimmed].length > PROJECT_NAME_MAX_LENGTH) return `Utilise au maximum ${PROJECT_NAME_MAX_LENGTH} caractères.`;
  return null;
}
