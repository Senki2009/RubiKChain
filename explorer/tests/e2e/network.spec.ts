import { test, expect } from "@playwright/test";
import { demoRead } from "../../src/lib/demo";
import AxeBuilder from "@axe-core/playwright";

test("CPU measurements preserve exact values, support older nodes and hide stale data", async ({ page }, testInfo) => {
  let enabled = false;
  let available = true;
  let failed = false;
  let backend = "cpu";
  await page.route("**/api/mining/worker", route => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ backend: null, phase: "unavailable", error: null, updated_at: null }),
  }));
  await page.route("**/api/mining/control", async route => {
    if (failed) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Test node disconnected" }) });
    if (route.request().method() === "POST") enabled = route.request().postDataJSON().enabled;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({
      enabled, miner: "ab".repeat(32), backend, tick_ms: 250, hashes_per_tick: 1024,
      ...(available ? { telemetry: { attempts: "9007199254740993", blocks_found: "3", uptime_ms: "2000", enabled_ms: "1000", average_hps: "9007199254740993" } } : {}),
    }) });
  });
  await page.route("**/api/mining?**", async route => {
    const resource = new URL(route.request().url()).searchParams.get("resource");
    const data = resource === "network" ? { status: demoRead("/v1/status"), monetary: demoRead("/v1/monetary") }
      : demoRead(resource === "status" ? "/v1/status" : "/v1/blocks");
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, mode: "demo", data }) });
  });
  await page.goto("/mining");
  const control = page.getByRole("region", { name: "Mining control", exact: true });
  await expect(control.getByText("9,007,199,254,740,993 H/s", { exact: true })).toBeVisible();
  await expect(control.getByText("Mining stopped", { exact: true })).toBeVisible();
  await control.getByRole("button", { name: "Start mining", exact: true }).click();
  await expect(control.getByText("Mining active", { exact: true })).toBeVisible();
  await control.getByRole("button", { name: "Stop mining", exact: true }).click();
  await expect(control.getByText("Mining stopped", { exact: true })).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await control.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include(".m-mining-control").analyze()).violations).toEqual([]);
    await control.screenshot({ path: testInfo.outputPath(`cpu-measurements-${width}.png`) });
  }
  failed = true;
  await expect(control.getByText("Measurements unconfirmed. Check the node connection.")).toBeVisible();
  await expect(control.getByRole("definition")).toHaveCount(0);
  failed = false;
  available = false;
  await control.getByRole("button", { name: "Check state", exact: true }).click();
  await expect(control.getByText("Mining measurements are not available from this node.")).toBeVisible();
  await expect(control.getByRole("button", { name: "Start mining", exact: true })).toBeEnabled();
  backend = "external";
  await control.getByRole("button", { name: "Start mining", exact: true }).click();
  await expect(control.getByText("Worker jobs enabled", { exact: true })).toBeVisible();
  await expect(control.getByText("CPU workload", { exact: true })).toHaveCount(0);
  await expect(control.getByText(/External worker mode\. Start enables jobs/)).toBeVisible();
  await expect(control.getByText(/Worker activity cannot be confirmed/)).toBeVisible();
  await control.getByRole("button", { name: "Stop mining", exact: true }).click();
  await expect(control.getByText("Worker jobs stopped", { exact: true })).toBeVisible();
});

test("timed mining reports next work and real header seconds rather than initial bits", async ({ page }) => {
  const base = demoRead("/v1/status") as Record<string, unknown>;
  const status = { ...base, difficulty_policy: "epoch_60_v1", last_timestamp: "1800000000", target_block_seconds: 60 };
  await page.route("**/api/mining?**", async route => {
    const resource = new URL(route.request().url()).searchParams.get("resource");
    let value;
    if (resource === "network") value = { ok: true, mode: "demo", data: { status, monetary: demoRead("/v1/monetary") } };
    else if (resource === "status") value = { mode: "demo", data: status };
    else {
      const blocks = demoRead("/v1/blocks") as { items: Record<string, unknown>[] };
      value = { mode: "demo", data: { ...blocks, items: blocks.items.map(b => ({ ...b, timestamp: "1800000000" })) } };
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(value) });
  });
  await page.goto("/mining");
  await expect(page.getByText("16 work / block", { exact: true })).toBeVisible();
  await expect(page.getByText("Retarget every 60 blocks · target spacing 60 seconds", { exact: true })).toBeVisible();
  await expect(page.locator("tbody")).toContainText("1800000000");
  await expect(page.getByText("Fixed difficulty · SHA-256 PoW", { exact: true })).toHaveCount(0);
});
