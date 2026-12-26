import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/mining",
  workers: 1,
  timeout: 60000,
  expect: { timeout: 15000 },
  use: {
    baseURL: "http://localhost:3101",
    browserName: "chromium",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev -- --port 3101",
    url: "http://localhost:3101/mining",
    reuseExistingServer: false,
    timeout: 180000,
    env: { RUBIK_SITE_MODE: "local", RUBIK_MINING_MODE: "demo", RUBIK_EXPLORER_MODE: "demo" },
  },
});
