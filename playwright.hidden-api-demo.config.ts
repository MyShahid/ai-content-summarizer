import { defineConfig, devices } from "@playwright/test";

// Local-only demo of Hidden API mode: npm run demo:hidden-api
// Starts its own dev server on port 3100 with HIDDEN_API_ENABLED=true.
// Output (screenshots, responses, video) goes to demo-output/hidden-api/ (git-ignored).
const PORT = 3100;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "hidden-api-demo.spec.ts",
  // 3 sites with real Groq calls, a one-minute wait for the rate limit, and the robots case.
  timeout: 8 * 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "demo-output/hidden-api/.playwright-artifacts",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${PORT}`,
  },
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { HIDDEN_API_ENABLED: "true" },
  },
});
