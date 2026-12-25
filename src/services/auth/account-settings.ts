import type { components } from "@/types/api.generated";

/**
 * Types and runtime parsers of the account settings endpoints: active
 * sessions, email change and data export (aliased from the generated
 * OpenAPI types, src/types/api.generated.ts).
 */
type Schemas = components["schemas"];

/** GET /api/v1/auth/sessions (items) */
export type ActiveSession = Schemas["SessionResponse"];
/** DELETE /api/v1/auth/sessions/others */
export type SessionsRevoked = Schemas["SessionsRevoked"];
/** POST /api/v1/accounts/me/email-change */
export type EmailChangeRequest = Schemas["EmailChangeRequest"];
export type EmailChangeResponse = Schemas["EmailChangeResponse"];
/** GET /api/v1/accounts/me/export */
export type AccountExport = Schemas["AccountExport"];

export const accountSettingsPaths = {
  sessions: "/api/v1/auth/sessions",
  otherSessions: "/api/v1/auth/sessions/others",
  session: (id: string) => `/api/v1/auth/sessions/${encodeURIComponent(id)}`,
  emailChange: "/api/v1/accounts/me/email-change",
  export: "/api/v1/accounts/me/export",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function parseSession(body: unknown): ActiveSession {
  if (
    isRecord(body) &&
    typeof body.id === "string" &&
    typeof body.device_label === "string" &&
    (body.user_agent === null || typeof body.user_agent === "string") &&
    isTimestamp(body.created_at) &&
    isTimestamp(body.last_used_at) &&
    typeof body.current === "boolean"
  ) {
    return {
      id: body.id,
      device_label: body.device_label,
      user_agent: body.user_agent,
      created_at: body.created_at,
      last_used_at: body.last_used_at,
      current: body.current,
    };
  }
  throw new TypeError("Session invalide");
}

export function parseSessionList(body: unknown): ActiveSession[] {
  if (isRecord(body) && Array.isArray(body.items)) return body.items.map(parseSession);
  throw new TypeError("Liste de sessions invalide");
}

export function parseSessionsRevoked(body: unknown): SessionsRevoked {
  if (isRecord(body) && typeof body.revoked === "number" && Number.isInteger(body.revoked) && body.revoked >= 0) {
    return { revoked: body.revoked };
  }
  throw new TypeError("Réponse de déconnexion invalide");
}

export function parseEmailChangeResponse(body: unknown): EmailChangeResponse {
  if (isRecord(body) && typeof body.new_email === "string" && isTimestamp(body.expires_at)) {
    return { new_email: body.new_email, expires_at: body.expires_at };
  }
  throw new TypeError("Réponse de changement d'e-mail invalide");
}

export const EXPORT_FORMAT = "creative-ai-studio.account-export";

/** Checks the envelope of an export; the content is saved as received. */
export function parseAccountExport(body: unknown): AccountExport {
  if (
    isRecord(body) &&
    body.format === EXPORT_FORMAT &&
    typeof body.format_version === "number" &&
    isTimestamp(body.exported_at) &&
    isRecord(body.account) &&
    Array.isArray(body.sessions) &&
    Array.isArray(body.projects) &&
    Array.isArray(body.media) &&
    Array.isArray(body.generations)
  ) {
    return body as unknown as AccountExport;
  }
  throw new TypeError("Export invalide");
}

/** File name of a downloaded export, e.g. creative-ai-studio-export-2026-12-08.json. */
export function exportFileName(exportedAt: string): string {
  const date = new Date(exportedAt);
  const day = Number.isNaN(date.getTime()) ? "export" : date.toISOString().slice(0, 10);
  return `creative-ai-studio-export-${day}.json`;
}

/** Sessions sorted for display: the current one first, then the most recently used. */
export function sortSessions(sessions: readonly ActiveSession[]): ActiveSession[] {
  return [...sessions].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    return Date.parse(b.last_used_at) - Date.parse(a.last_used_at);
  });
}
