import type { Page, Request } from "@playwright/test";

/**
 * Browser-level mock of the accounts API for the e2e tests that do not need
 * a live backend account. Requests to /api/v1/* are answered by the handlers
 * given per test (with the CORS headers a real cross-origin backend sends);
 * anything else (e.g. /health) still reaches the real backend.
 */
export const backendUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const frontendOrigin = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`;

const corsHeaders = {
  "Access-Control-Allow-Origin": frontendOrigin,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match",
  "Access-Control-Expose-Headers": "ETag, Location, Retry-After",
};

export interface MockReply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** A reply, a function computing one, or "abort" to fail the connection. */
export type MockHandler = MockReply | "abort" | ((request: Request) => MockReply | "abort");

export interface RecordedCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export async function mockAccountsApi(page: Page, handlers: Record<string, MockHandler | MockHandler[]>) {
  const calls: RecordedCall[] = [];
  const queues = new Map(Object.entries(handlers).map(([key, value]) => [key, Array.isArray(value) ? [...value] : [value]]));

  await page.route(`${backendUrl}/api/v1/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const path = new URL(request.url()).pathname;
    const key = `${request.method()} ${path}`;
    calls.push({ method: request.method(), path, headers: request.headers(), body: request.postDataJSON() });

    const queue = queues.get(key);
    // The last handler of a queue answers every further call.
    const handler = queue && (queue.length > 1 ? queue.shift() : queue[0]);
    if (!handler) {
      await route.fulfill({
        status: 404,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "not_found", message: `No mock for ${key}` } }),
      });
      return;
    }
    const reply = typeof handler === "function" ? handler(request) : handler;
    if (reply === "abort") {
      await route.abort("connectionrefused");
      return;
    }
    await route.fulfill({
      status: reply.status,
      headers: { ...corsHeaders, ...reply.headers },
      contentType: "application/json",
      body: reply.body === undefined ? "" : JSON.stringify(reply.body),
    });
  });

  return {
    calls,
    callsTo: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path),
  };
}

export function apiError(status: number, code: string, message = code, headers?: Record<string, string>): MockReply {
  return { status, body: { error: { code, message } }, headers };
}

export function accountBody(overrides: Record<string, unknown> = {}) {
  return {
    id: "6f1c5f8e-1111-4222-8333-944455556666",
    email: "ada@example.com",
    display_name: "Ada",
    email_verified: false,
    created_at: "2026-12-01T10:00:00Z",
    version: 1,
    ...overrides,
  };
}

export function tokenBody(suffix: string, account: Record<string, unknown> = accountBody()) {
  return {
    access_token: `access-${suffix}`,
    token_type: "bearer",
    access_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    refresh_token: `refresh-${suffix}`,
    refresh_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    account,
  };
}

export const REFRESH_TOKEN_KEY = "cas.auth.refresh_token";

/** Starts the page with a stored refresh token (a previous session). */
export async function withStoredSession(page: Page, token = "refresh-0") {
  await page.addInitScript(
    ([key, value]) => {
      // Only on the first load, so that sign-out or deletion are not undone by a reload.
      if (!sessionStorage.getItem("e2e-seeded")) {
        sessionStorage.setItem("e2e-seeded", "1");
        localStorage.setItem(key, value);
      }
    },
    [REFRESH_TOKEN_KEY, token] as const,
  );
}
