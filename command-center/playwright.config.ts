import { defineConfig, devices } from "@playwright/test";
import "./src/load-env";
/** Runs the real app and worker against the local Supabase, with the offline test model in place of a provider. Needs `npm run db:start` and `npm run build`. */
const PORT = 3100, url = `http://localhost:${PORT}`;
const env = { ...(process.env as Record<string, string>), APP_URL: url, PORT: String(PORT), ANTHROPIC_API_KEY: "mock-key", ANTHROPIC_BASE_URL: "http://127.0.0.1:4110", XAI_BASE_URL: "http://127.0.0.1:4110", MOCK_PORT: "4110", WORKER_POLL_MS: "400", NODE_OPTIONS: "--import ./tests/mock-services.mjs" };
export default defineConfig({
  testDir: "tests/e2e", timeout: 60_000, expect: { timeout: 15_000 }, fullyParallel: false, workers: 2, reporter: "list",
  use: { baseURL: url, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, testMatch: /desktop/ }, { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile/ }],
  webServer: { command: 'npx concurrently -k "tsx tests/mock-anthropic.ts" "tsx src/worker.ts" "next start"', url: `${url}/login`, env, reuseExistingServer: false, timeout: 60_000, gracefulShutdown: { signal: "SIGTERM", timeout: 5000 } },
});
