import { defineConfig, devices } from "@playwright/test";

/**
 * Tests of the GitHub Pages build (scripts/build-pages.mjs → out/): the static
 * app with its on-device backend, served under the repository path like on
 * GitHub Pages. Build first with PAGES_ORIGIN=http://localhost:4400.
 */
const port = 4400;
export default defineConfig({
  testDir: "e2e-pages",
  timeout: 240_000,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${port}`, trace: "off" },
  projects: [{ name: "iphone-chromium", use: { ...devices["iPhone 15"], browserName: "chromium" } }],
  webServer: {
    command: `node scripts/serve-pages.mjs ${port}`,
    url: `http://localhost:${port}/creative-ai-studio/`,
    reuseExistingServer: !process.env.CI,
  },
});
