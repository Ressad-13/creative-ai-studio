/**
 * French labels of the home screen, dependency-free (the unit tests import it).
 */
export type HomeProjectKind = "photo" | "video" | "audio" | "mixed";

export const homeKindLabels: Record<HomeProjectKind, string> = {
  photo: "Photo",
  video: "Vidéo",
  audio: "Audio",
  mixed: "Multimédia",
};

/** Where "Continuer" leads: the studio editor of the project, or its page for mixed projects. */
export function projectOpenHref(project: { id: string; kind: string }): string {
  const id = encodeURIComponent(project.id);
  if (project.kind === "photo") return `/photo-studio/${id}`;
  if (project.kind === "video") return `/video-studio/${id}`;
  if (project.kind === "audio") return `/audio-studio/${id}`;
  return `/project-management/${id}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const relative = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
const dayMonth = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short", year: "numeric" });

/** "à l'instant", "il y a 5 min", "il y a 2 heures", "hier", "il y a 3 jours", then "12 déc." (year when not the current one). */
export function relativeDate(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const elapsed = now.getTime() - date.getTime();
  if (elapsed < MINUTE) return "à l'instant";
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), "minute");
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), "hour");
  if (elapsed < 7 * DAY) return relative.format(-Math.max(1, Math.round(elapsed / DAY)), "day");
  return (date.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear).format(date);
}
