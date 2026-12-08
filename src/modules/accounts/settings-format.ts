/**
 * Display helpers of the account settings page (pure functions, unit tested).
 */

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago", then a date. */
export function formatRelativeTime(iso: string, now: number = Date.now(), locale = "en"): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "unknown";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  const plural = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"} ago`;
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, "hour");
  const days = Math.floor(hours / 24);
  if (days < 30) return plural(days, "day");
  return formatDate(iso, locale);
}

/** A readable absolute date, e.g. "8 Dec 2026, 10:15". */
export function formatDate(iso: string, locale = "en"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** "1 other session was signed out." / "No other session was signed in." */
export function describeRevoked(count: number): string {
  if (count === 0) return "No other session was signed in.";
  return count === 1 ? "1 other session was signed out." : `${count} other sessions were signed out.`;
}
