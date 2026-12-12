import { defineConfig, devices } from "@playwright/test";

const externalBaseUrl = process.env.E2E_BASE_URL;
const baseURL = externalBaseUrl || "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  // The Hidden API demo is local-only and runs with its own config (npm run demo:hidden-api).
  testIgnore: "**/hidden-api-demo.spec.ts",
  // About 60 seconds per test: the HTML and JSON tests wait for a real Groq call.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Run one test at a time to stay well under the app's 10 requests/minute limit.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Start the dev server only when testing locally.
  webServer: externalBaseUrl
    ? undefined
    : {
        command: "npm run dev",
        url: "http://localhost:3000",
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
