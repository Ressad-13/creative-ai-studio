import type { ApiClient } from "@/services/api/client";
import type {
  AccountCreateRequest,
  AccountResponse,
  PasswordResetConfirmRequest,
  TokenResponse,
} from "@/types/accounts";
import { parseAccountResponse, parseTokenResponse } from "./parsers";

/**
 * Raw calls to the accounts and authentication endpoints (/api/v1).
 * Calls that need an access token receive it explicitly; the session
 * manager is responsible for obtaining and renewing it.
 */

/** Password hashing makes these endpoints slower than a plain read. */
export const AUTH_TIMEOUT_MS = 15_000;

export const accountPaths = {
  accounts: "/api/v1/accounts",
  me: "/api/v1/accounts/me",
  password: "/api/v1/accounts/me/password",
  deletion: "/api/v1/accounts/me/deletion",
  verificationEmail: "/api/v1/accounts/me/verification-email",
  emailVerification: "/api/v1/accounts/email-verification",
  sessions: "/api/v1/auth/sessions",
  currentSession: "/api/v1/auth/sessions/current",
  refresh: "/api/v1/auth/refresh",
  passwordReset: "/api/v1/auth/password-reset",
  passwordResetConfirm: "/api/v1/auth/password-reset/confirm",
} as const;

export async function createAccount(client: ApiClient, request: AccountCreateRequest): Promise<AccountResponse> {
  const { data } = await client.request(accountPaths.accounts, {
    method: "POST",
    body: request,
    parse: parseAccountResponse,
    timeoutMs: AUTH_TIMEOUT_MS,
  });
  return data;
}

export async function createSession(client: ApiClient, email: string, password: string): Promise<TokenResponse> {
  const { data } = await client.request(accountPaths.sessions, {
    method: "POST",
    body: { email, password },
    parse: parseTokenResponse,
    timeoutMs: AUTH_TIMEOUT_MS,
  });
  return data;
}

export async function refreshSession(client: ApiClient, refreshToken: string): Promise<TokenResponse> {
  const { data } = await client.request(accountPaths.refresh, {
    method: "POST",
    body: { refresh_token: refreshToken },
    parse: parseTokenResponse,
    timeoutMs: AUTH_TIMEOUT_MS,
  });
  return data;
}

export async function verifyEmail(client: ApiClient, token: string): Promise<void> {
  await client.request(accountPaths.emailVerification, { method: "POST", body: { token } });
}

export async function requestPasswordReset(client: ApiClient, email: string): Promise<void> {
  await client.request(accountPaths.passwordReset, { method: "POST", body: { email }, timeoutMs: AUTH_TIMEOUT_MS });
}

export async function confirmPasswordReset(client: ApiClient, request: PasswordResetConfirmRequest): Promise<void> {
  await client.request(accountPaths.passwordResetConfirm, {
    method: "POST",
    body: request,
    timeoutMs: AUTH_TIMEOUT_MS,
  });
}
