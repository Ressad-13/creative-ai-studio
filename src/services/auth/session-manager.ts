import { ApiError, isApiError, type ApiClient, type ApiResult, type RequestOptions } from "@/services/api/client";
import type { AccountCreateRequest, AccountResponse, TokenResponse } from "@/types/accounts";
import * as accountsApi from "./accounts-api";
import {
  accountSettingsPaths,
  parseAccountExport,
  parseEmailChangeResponse,
  parseSessionList,
  parseSessionsRevoked,
  type AccountExport,
  type ActiveSession,
  type EmailChangeResponse,
} from "./account-settings";
import { parseAccountResponse } from "./parsers";
import type { RefreshTokenStore } from "./token-storage";

export type SessionStatus = "loading" | "signed_in" | "signed_out";

export interface SessionSnapshot {
  status: SessionStatus;
  account: AccountResponse | null;
  /**
   * Set when a stored session could not be checked because the backend did
   * not answer (network error, timeout, 5xx). The refresh token is kept, so
   * `restore()` can be retried.
   */
  restoreError: ApiError | null;
}

export interface SessionManagerOptions {
  client: ApiClient;
  store: RefreshTokenStore;
  /** Clock, injectable for tests. */
  now?: () => number;
  /** Renew the access token this long before it expires (ms). */
  expiryMarginMs?: number;
}

export const LOADING_SNAPSHOT: SessionSnapshot = Object.freeze({ status: "loading", account: null, restoreError: null });

/** True when a 401 means "the access token was rejected" (not, e.g., a wrong password). */
export function isTokenRejection(error: unknown): boolean {
  return isApiError(error) && error.status === 401 && (error.code === undefined || error.code === "unauthorized");
}

/** True when a refresh failure means the session is over (not a transient failure). */
function isSessionEnded(error: unknown): boolean {
  return isApiError(error) && error.kind === "http" && (error.status === 401 || error.code === "invalid_refresh_token");
}

function sessionEndedError(): ApiError {
  return new ApiError("http", "Ta session est terminée. Reconnecte-toi.", { status: 401, code: "unauthorized" });
}

export interface SignUpResult {
  account: AccountResponse;
  /** False when the account was created but the automatic sign-in failed. */
  signedIn: boolean;
  signInError?: unknown;
}

/**
 * Client-side session state for the bearer-token API.
 *
 * - The access token is kept in memory only; the refresh token is persisted
 *   by the injected store (localStorage in the browser).
 * - An expired or rejected access token is renewed once, with a single
 *   in-flight refresh shared by concurrent requests.
 * - Sign-out always clears the local session, even when the network call fails.
 * - Observable with subscribe/getSnapshot (useSyncExternalStore).
 */
export class SessionManager {
  private readonly client: ApiClient;
  private readonly store: RefreshTokenStore;
  private readonly now: () => number;
  private readonly expiryMarginMs: number;

  private snapshot: SessionSnapshot = LOADING_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private accessToken: string | null = null;
  private accessExpiresAt = 0;
  private refreshInFlight: Promise<string> | null = null;
  private restoreInFlight: Promise<void> | null = null;
  /** Incremented whenever the local session is cleared, to discard late results. */
  private generation = 0;
  private unsubscribeStore: (() => void) | null = null;
  private started = false;

  constructor({ client, store, now = Date.now, expiryMarginMs = 15_000 }: SessionManagerOptions) {
    this.client = client;
    this.store = store;
    this.now = now;
    this.expiryMarginMs = expiryMarginMs;
  }

  // ---- Observable state -------------------------------------------------

  getSnapshot = (): SessionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setSnapshot(next: SessionSnapshot) {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private setAccount(account: AccountResponse) {
    this.setSnapshot({ status: "signed_in", account, restoreError: null });
  }

  // ---- Lifecycle ------------------------------------------------------------

  /** Restores the stored session once per page load (idempotent). */
  start(): void {
    if (this.started) return;
    this.started = true;
    void this.restore();
  }

  /** Restores the session from the stored refresh token (at start-up, or to retry). */
  restore(): Promise<void> {
    this.restoreInFlight ??= this.doRestore().finally(() => {
      this.restoreInFlight = null;
    });
    return this.restoreInFlight;
  }

  private async doRestore(): Promise<void> {
    if (!this.store.get()) {
      this.setSnapshot({ status: "signed_out", account: null, restoreError: null });
      return;
    }
    if (this.snapshot.status !== "signed_in") this.setSnapshot({ ...LOADING_SNAPSHOT });
    try {
      await this.refresh();
    } catch (error) {
      if (isSessionEnded(error)) return; // Already cleared by refresh().
      this.setSnapshot({
        status: "signed_out",
        account: null,
        restoreError: isApiError(error) ? error : new ApiError("network", "Impossible de joindre le serveur."),
      });
    }
  }

  /** Follows sign-in and sign-out performed in other tabs. Returns a cleanup function. */
  watchOtherTabs(): () => void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = this.store.subscribe((token) => {
      if (token === null) {
        this.clearLocal({ keepStore: true });
      } else if (this.snapshot.status === "signed_out") {
        void this.restore();
      }
    });
    return () => {
      this.unsubscribeStore?.();
      this.unsubscribeStore = null;
    };
  }

  private applyTokens(tokens: TokenResponse) {
    this.accessToken = tokens.access_token;
    this.accessExpiresAt = Date.parse(tokens.access_expires_at);
    this.store.set(tokens.refresh_token);
    this.setAccount(tokens.account);
  }

  private clearLocal({ keepStore = false }: { keepStore?: boolean } = {}) {
    this.generation += 1;
    this.accessToken = null;
    this.accessExpiresAt = 0;
    if (!keepStore) this.store.clear();
    this.setSnapshot({ status: "signed_out", account: null, restoreError: null });
  }

  // ---- Tokens ---------------------------------------------------------------

  /**
   * Renews the access token. Concurrent callers share the same in-flight
   * request. On a definitive failure (401) the local session is cleared.
   */
  refresh(): Promise<string> {
    this.refreshInFlight ??= this.doRefresh().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async doRefresh(): Promise<string> {
    const generation = this.generation;
    let token = this.store.get();
    // At most two attempts: another tab may rotate the token while we use it.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!token) break;
      try {
        const tokens = await accountsApi.refreshSession(this.client, token);
        if (generation !== this.generation) throw sessionEndedError(); // Signed out meanwhile.
        this.applyTokens(tokens);
        return tokens.access_token;
      } catch (error) {
        if (!isSessionEnded(error) || generation !== this.generation) throw error;
        const current = this.store.get();
        if (current && current !== token) {
          token = current; // Rotated by another tab: retry with the new token.
          continue;
        }
        this.clearLocal();
        throw error;
      }
    }
    if (generation === this.generation) this.clearLocal();
    throw sessionEndedError();
  }

  private async currentAccessToken(): Promise<string> {
    if (this.accessToken && this.now() < this.accessExpiresAt - this.expiryMarginMs) return this.accessToken;
    if (!this.store.get()) throw sessionEndedError();
    return this.refresh();
  }

  /** Token to retry with after `rejected` was refused: reuses a refresh done meanwhile. */
  private async tokenAfterRejection(rejected: string): Promise<string> {
    if (this.accessToken && this.accessToken !== rejected) return this.accessToken;
    return this.refresh();
  }

  /**
   * Performs an authenticated request. A rejected access token (401
   * unauthorized) triggers one refresh and one retry; a second rejection
   * ends the local session.
   */
  async authorizedRequest<T = undefined>(path: string, options: RequestOptions<T> = {}): Promise<ApiResult<T>> {
    const token = await this.currentAccessToken();
    try {
      return await this.client.request(path, { ...options, accessToken: token });
    } catch (error) {
      if (!isTokenRejection(error)) throw error;
    }
    const generation = this.generation;
    const retryToken = await this.tokenAfterRejection(token);
    try {
      return await this.client.request(path, { ...options, accessToken: retryToken });
    } catch (error) {
      if (isTokenRejection(error) && generation === this.generation) this.clearLocal();
      throw error;
    }
  }

  // ---- Actions --------------------------------------------------------------

  async signIn(email: string, password: string): Promise<AccountResponse> {
    const tokens = await accountsApi.createSession(this.client, email, password);
    this.generation += 1; // Discard any refresh started for a previous session.
    this.applyTokens(tokens);
    return tokens.account;
  }

  async signUp(request: AccountCreateRequest): Promise<SignUpResult> {
    const account = await accountsApi.createAccount(this.client, request);
    try {
      await this.signIn(request.email, request.password);
      return { account: this.snapshot.account ?? account, signedIn: true };
    } catch (signInError) {
      return { account, signedIn: false, signInError };
    }
  }

  /** Revokes the session on the server when possible; always clears it locally. */
  async signOut(): Promise<void> {
    try {
      if (this.accessToken || this.store.get()) {
        await this.authorizedRequest(accountsApi.accountPaths.currentSession, {
          method: "DELETE",
          timeoutMs: accountsApi.AUTH_TIMEOUT_MS,
        });
      }
    } catch {
      // Network failure or already revoked: the local session is cleared anyway.
    } finally {
      this.clearLocal();
    }
  }

  async reloadAccount(): Promise<AccountResponse> {
    const { data } = await this.authorizedRequest(accountsApi.accountPaths.me, { parse: parseAccountResponse });
    this.setAccount(data);
    return data;
  }

  /** PATCH with If-Match: answers 409 version_conflict when `version` is outdated. */
  async updateDisplayName(displayName: string | null, version: number): Promise<AccountResponse> {
    const { data } = await this.authorizedRequest(accountsApi.accountPaths.me, {
      method: "PATCH",
      body: { display_name: displayName },
      headers: { "If-Match": String(version) },
      parse: parseAccountResponse,
    });
    this.setAccount(data);
    return data;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.authorizedRequest(accountsApi.accountPaths.password, {
      method: "POST",
      body: { current_password: currentPassword, new_password: newPassword },
      timeoutMs: accountsApi.AUTH_TIMEOUT_MS,
    });
  }

  async deleteAccount(password: string): Promise<void> {
    await this.authorizedRequest(accountsApi.accountPaths.deletion, {
      method: "POST",
      body: { password },
      timeoutMs: accountsApi.AUTH_TIMEOUT_MS,
    });
    this.clearLocal();
  }

  async requestVerificationEmail(): Promise<void> {
    await this.authorizedRequest(accountsApi.accountPaths.verificationEmail, { method: "POST" });
  }

  /** Public endpoint; refreshes the signed-in account afterwards, when there is one. */
  async verifyEmail(token: string): Promise<void> {
    await accountsApi.verifyEmail(this.client, token);
    if (this.snapshot.status === "signed_in") await this.reloadAccount().catch(() => undefined);
  }

  // ---- Active sessions, email change, data export ------------------------

  async listSessions(): Promise<ActiveSession[]> {
    const { data } = await this.authorizedRequest(accountSettingsPaths.sessions, { parse: parseSessionList });
    return data;
  }

  /** Revokes one session; revoking the current one signs out locally too. */
  async revokeSession(session: Pick<ActiveSession, "id" | "current">): Promise<void> {
    await this.authorizedRequest(accountSettingsPaths.session(session.id), { method: "DELETE" });
    if (session.current) this.clearLocal();
  }

  /** "Déconnecter partout ailleurs": returns how many sessions were signed out. */
  async signOutOtherSessions(): Promise<number> {
    const { data } = await this.authorizedRequest(accountSettingsPaths.otherSessions, {
      method: "DELETE",
      parse: parseSessionsRevoked,
    });
    return data.revoked;
  }

  /** Sends a confirmation link to the new address; the email changes once it is opened. */
  async requestEmailChange(newEmail: string, currentPassword: string): Promise<EmailChangeResponse> {
    const { data } = await this.authorizedRequest(accountSettingsPaths.emailChange, {
      method: "POST",
      body: { new_email: newEmail, current_password: currentPassword },
      parse: parseEmailChangeResponse,
      timeoutMs: accountsApi.AUTH_TIMEOUT_MS,
    });
    return data;
  }

  async exportData(): Promise<AccountExport> {
    const { data } = await this.authorizedRequest(accountSettingsPaths.export, {
      parse: parseAccountExport,
      timeoutMs: 60_000,
    });
    return data;
  }

  requestPasswordReset(email: string): Promise<void> {
    return accountsApi.requestPasswordReset(this.client, email);
  }

  confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    return accountsApi.confirmPasswordReset(this.client, { token, new_password: newPassword });
  }
}
