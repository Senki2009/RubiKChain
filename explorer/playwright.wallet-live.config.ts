import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/wallet-live", workers: 1, timeout: 90000,
  expect: { timeout: 15000 },
  use: { baseURL: "http://127.0.0.1:3101", browserName: "chromium", trace: "retain-on-failure" },
  webServer: {
    command: "npm run start -- --port 3101 --hostname 127.0.0.1",
    url: "http://127.0.0.1:3101/wallet", reuseExistingServer: false, timeout: 60000,
    env: { RUBIK_SITE_MODE: "local", RUBIK_WALLET_ORIGIN: "http://127.0.0.1:3101", RUBIK_MINING_MODE: "live", RUBIK_WALLET_MODE: "live", RUBIK_EXPLORER_MODE: "live", RUBIK_NODE_URL: "http://127.0.0.1:42141" },
  },
});
