// Scripted fetch for the unit tests: each call is matched against the
// queued handlers in order and recorded for assertions.

export function jsonResponse(status, body, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export function errorResponse(status, code, message = code, headers = {}, details) {
  return jsonResponse(status, { error: { code, message, ...(details ? { details } : {}) } }, headers);
}

export function createFakeFetch() {
  const handlers = [];
  const calls = [];
  async function fakeFetch(url, init = {}) {
    const call = {
      url: String(url),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: init.body ? JSON.parse(init.body) : undefined,
      signal: init.signal,
    };
    calls.push(call);
    const index = handlers.findIndex((handler) => handler.match(call));
    if (index === -1) throw new Error(`Unexpected request ${call.method} ${call.url}`);
    const [handler] = takeHandler(handlers, index);
    return handler.respond(call);
  }
  function takeHandler(list, index) {
    return list[index].persistent ? [list[index]] : list.splice(index, 1);
  }
  return {
    fetch: fakeFetch,
    calls,
    /** Queues a one-shot response for METHOD path. */
    on(method, path, respond, { persistent = false } = {}) {
      handlers.push({
        match: (call) => call.method === method && new URL(call.url).pathname === path,
        respond: typeof respond === "function" ? respond : () => respond.clone(),
        persistent,
      });
    },
    pending: () => handlers.filter((handler) => !handler.persistent).length,
  };
}

export function account(overrides = {}) {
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

export function tokens(suffix, overrides = {}) {
  return {
    access_token: `access-${suffix}`,
    token_type: "bearer",
    access_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    refresh_token: `refresh-${suffix}`,
    refresh_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    account: account(),
    ...overrides,
  };
}

/** Resolves after pending microtasks and timers queued so far. */
export const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
