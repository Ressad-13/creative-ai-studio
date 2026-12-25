/**
 * Display helpers of the account settings page (pure functions, unit tested).
 */

/** "à l'instant", "il y a 5 minutes", "il y a 3 heures", "il y a 2 jours", puis une date. */
export function formatRelativeTime(iso: string, now: number = Date.now(), locale = "fr"): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "inconnue";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  const plural = (value: number, unit: string) => `il y a ${value} ${unit}${value === 1 ? "" : "s"}`;
  if (seconds < 60) return "à l'instant";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, "heure");
  const days = Math.floor(hours / 24);
  if (days < 30) return plural(days, "jour");
  return formatDate(iso, locale);
}

/** A readable absolute date, e.g. "8 Dec 2026, 10:15". */
export function formatDate(iso: string, locale = "fr"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "inconnue";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** "1 autre session a été déconnectée." / "Aucune autre session n'était connectée." */
export function describeRevoked(count: number): string {
  if (count === 0) return "Aucune autre session n'était connectée.";
  return count === 1 ? "1 autre session a été déconnectée." : `${count} autres sessions ont été déconnectées.`;
}
