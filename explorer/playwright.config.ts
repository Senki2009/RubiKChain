import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: { timeout: 15000 },
  use: {
    baseURL: "http://localhost:3100",
    browserName: "chromium",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev -- --port 3100",
    url: "http://localhost:3100/explorer",
    reuseExistingServer: false,
    timeout: 180000,
    env: { RUBIK_SITE_MODE: "local", RUBIK_EXPLORER_MODE: "demo", RUBIK_WALLET_MODE: "demo" },
  },
});
