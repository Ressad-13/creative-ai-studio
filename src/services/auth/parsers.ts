import type { AccountResponse, TokenResponse } from "@/types/accounts";

/**
 * Runtime validation of the accounts API payloads. Each parser throws on an
 * unexpected shape; the API client turns that into an `invalid_response` error.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

export function parseAccountResponse(body: unknown): AccountResponse {
  if (
    isRecord(body) &&
    typeof body.id === "string" &&
    typeof body.email === "string" &&
    (body.display_name === null || body.display_name === undefined || typeof body.display_name === "string") &&
    typeof body.email_verified === "boolean" &&
    isTimestamp(body.created_at) &&
    typeof body.version === "number" &&
    Number.isInteger(body.version)
  ) {
    return {
      id: body.id,
      email: body.email,
      display_name: (body.display_name as string | null | undefined) ?? "",
      email_verified: body.email_verified,
      created_at: body.created_at,
      version: body.version,
    };
  }
  throw new TypeError("Réponse de compte invalide");
}

export function parseTokenResponse(body: unknown): TokenResponse {
  if (
    isRecord(body) &&
    typeof body.access_token === "string" &&
    body.access_token !== "" &&
    typeof body.token_type === "string" &&
    body.token_type.toLowerCase() === "bearer" &&
    isTimestamp(body.access_expires_at) &&
    typeof body.refresh_token === "string" &&
    body.refresh_token !== "" &&
    isTimestamp(body.refresh_expires_at)
  ) {
    return {
      access_token: body.access_token,
      token_type: "bearer",
      access_expires_at: body.access_expires_at,
      refresh_token: body.refresh_token,
      refresh_expires_at: body.refresh_expires_at,
      account: parseAccountResponse(body.account),
    };
  }
  throw new TypeError("Réponse de jeton invalide");
}
