/**
 * Temporary: replace with aliases of src/types/api.generated.ts at integration.
 *
 * Contract of the accounts and authentication endpoints (track
 * backend-accounts), written by hand from the agreed specification because
 * contracts/openapi.json does not contain these schemas yet. Every other
 * module imports account types from this file only, so switching to the
 * generated types is a one-file change, e.g.
 *   export type AccountResponse = components["schemas"]["AccountResponse"];
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

/** Error body shared by every endpoint (already in the generated contract). */
export type ErrorResponse = Schemas["ErrorResponse"];
export type ErrorDetail = Schemas["ErrorDetail"];

export interface AccountResponse {
  id: string;
  email: string;
  display_name: string | null;
  email_verified: boolean;
  /** ISO 8601, UTC. */
  created_at: string;
  /** Optimistic concurrency version, sent back in If-Match on updates. */
  version: number;
}

export interface TokenResponse {
  access_token: string;
  token_type: "bearer";
  /** ISO 8601, UTC. */
  access_expires_at: string;
  refresh_token: string;
  /** ISO 8601, UTC. */
  refresh_expires_at: string;
  account: AccountResponse;
}

/** POST /api/v1/accounts */
export interface AccountCreateRequest {
  email: string;
  password: string;
  display_name?: string;
}

/** POST /api/v1/auth/sessions */
export interface SessionCreateRequest {
  email: string;
  password: string;
}

/** POST /api/v1/auth/refresh */
export interface RefreshRequest {
  refresh_token: string;
}

/** PATCH /api/v1/accounts/me (with If-Match: <version>) */
export interface AccountUpdateRequest {
  display_name: string | null;
}

/** POST /api/v1/accounts/me/password */
export interface PasswordChangeRequest {
  current_password: string;
  new_password: string;
}

/** POST /api/v1/accounts/me/deletion */
export interface AccountDeletionRequest {
  password: string;
}

/** POST /api/v1/accounts/email-verification */
export interface EmailVerificationRequest {
  token: string;
}

/** POST /api/v1/auth/password-reset */
export interface PasswordResetRequest {
  email: string;
}

/** POST /api/v1/auth/password-reset/confirm */
export interface PasswordResetConfirmRequest {
  token: string;
  new_password: string;
}

/** Error codes of the accounts API that the client handles specifically. */
export type AccountErrorCode =
  | "email_taken"
  | "invalid_credentials"
  | "too_many_attempts"
  | "too_many_requests"
  | "invalid_refresh_token"
  | "version_conflict"
  | "invalid_token"
  | "validation_error"
  | "unauthorized";

/** Password policy of the accounts API (characters). */
export const PASSWORD_POLICY = { minLength: 10, maxLength: 128 } as const;
