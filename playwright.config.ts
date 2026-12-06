import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the real frontend and the real FastAPI backend.
 * Both servers are started automatically unless they are already running
 * (for example the backend from `docker compose up`).
 *
 * The backend command expects the virtual environment from the README
 * instructions (backend/.venv). Set E2E_BACKEND_COMMAND to override it.
 * In CI, servers are started fresh unless E2E_REUSE_SERVERS=1 (used when the
 * backend already runs in Docker Compose).
 */
const frontendUrl = "http://localhost:3000";
const backendUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const reuseExistingServer = !process.env.CI || process.env.E2E_REUSE_SERVERS === "1";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: frontendUrl,
    trace: "off",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command:
        process.env.E2E_BACKEND_COMMAND ??
        ".venv/bin/uvicorn --factory app.main:create_app --host 127.0.0.1 --port 8000",
      cwd: "backend",
      url: `${backendUrl}/health/live`,
      reuseExistingServer,
      timeout: 60_000,
    },
    {
      command: "npm run dev -- --port 3000",
      url: frontendUrl,
      reuseExistingServer,
      timeout: 120_000,
    },
  ],
});
