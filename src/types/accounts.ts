/**
 * Types of the accounts and authentication endpoints, aliased from the
 * generated OpenAPI types (src/types/api.generated.ts, from contracts/openapi.json).
 * Every other module imports account types from this file only.
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

/** Error body shared by every endpoint. */
export type ErrorResponse = Schemas["ErrorResponse"];
export type ErrorDetail = Schemas["ErrorDetail"];

export type AccountResponse = Schemas["AccountResponse"];
export type TokenResponse = Schemas["TokenResponse"];
/** POST /api/v1/accounts */
export type AccountCreateRequest = Schemas["AccountCreate"];
/** POST /api/v1/auth/sessions */
export type SessionCreateRequest = Schemas["SignIn"];
/** POST /api/v1/auth/refresh */
export type RefreshRequest = Schemas["RefreshRequest"];
/** PATCH /api/v1/accounts/me (with If-Match: <version>) */
export type AccountUpdateRequest = Schemas["AccountUpdate"];
/** POST /api/v1/accounts/me/password */
export type PasswordChangeRequest = Schemas["PasswordChange"];
/** POST /api/v1/accounts/me/deletion */
export type AccountDeletionRequest = Schemas["AccountDeletion"];
/** POST /api/v1/accounts/email-verification */
export type EmailVerificationRequest = Schemas["EmailVerification"];
/** POST /api/v1/auth/password-reset */
export type PasswordResetRequest = Schemas["PasswordResetRequest"];
/** POST /api/v1/auth/password-reset/confirm */
export type PasswordResetConfirmRequest = Schemas["PasswordResetConfirm"];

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
