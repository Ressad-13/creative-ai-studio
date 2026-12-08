/**
 * Fixtures of the account settings endpoints (active sessions, email change,
 * data export) for the mocked e2e tests (shapes from contracts/openapi.json).
 */
export function sessionBody(overrides: Record<string, unknown> = {}) {
  return {
    id: "0b6f3c1e-aaaa-4bbb-8ccc-1234567890ab",
    device_label: "Chrome on Windows",
    user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36",
    created_at: "2026-12-01T10:00:00Z",
    last_used_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    current: false,
    ...overrides,
  };
}

export function exportBody(overrides: Record<string, unknown> = {}) {
  return {
    format: "creative-ai-studio.account-export",
    format_version: 1,
    exported_at: "2026-12-08T10:00:00Z",
    account: {
      id: "6f1c5f8e-1111-4222-8333-944455556666",
      email: "ada@example.com",
      display_name: "Ada",
      email_verified_at: null,
      created_at: "2026-12-01T10:00:00Z",
      updated_at: "2026-12-01T10:00:00Z",
      version: 1,
    },
    sessions: [],
    projects: [],
    media: [],
    generations: [],
    ...overrides,
  };
}
