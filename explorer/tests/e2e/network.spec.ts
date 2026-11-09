import { test, expect } from "@playwright/test";
import { demoRead } from "../../src/lib/demo";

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
