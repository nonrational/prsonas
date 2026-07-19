import { defineConfig, devices } from "@playwright/test";

// The steering-doc generation calls the real Anthropic API, so we keep the
// timeout generous — first-token can take several seconds before the stream
// finishes.
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 5 * 60 * 1000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    actionTimeout: 15_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "pnpm dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
