import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
test("dashboard, search, pagination, details, clipboard and accessibility", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/explorer");
  await expect(
    page.getByText("Demonstration mode", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "24", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText("Automatic refresh paused")).toBeVisible();
  await page.getByRole("button", { name: "Earlier", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Earlier blocks" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "14", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Newer", exact: true }).click();
  await page.getByLabel("Search blocks, transactions or addresses").fill("23");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Block 23", exact: true }),
  ).toBeVisible();
  const hash = createHash("sha256")
    .update("rubikscan-synthetic-23")
    .digest("hex");
  await page.getByRole("button", { name: `Copy ${hash}`, exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(hash);
  await page.locator('a[href^="/explorer/tx/"]').first().click();
  await expect(
    page.getByRole("heading", { name: "Signed transfer" }),
  ).toBeVisible();
  await expect(
    page.getByText("18,446,744,073,709,500,000 base units", { exact: true }),
  ).toBeVisible();
  await page.locator('main a[href^="/explorer/address/"]').first().click();
  await expect(
    page.getByText("18,446,744,073,709,551,615 base units", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Confirmed transfer history" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Consensus", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No validator set" }),
  ).toBeVisible();
  await page.goto("/explorer");
  await expect(
    page.getByRole("link", { name: "24", exact: true }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
test("invalid, unknown and empty records; API validates identifiers", async ({
  page,
  request,
}) => {
  await page.goto("/explorer/block/bad");
  await expect(
    page.getByRole("heading", { name: "Data unavailable" }),
  ).toBeVisible();
  await page.goto(`/explorer/tx/${"f".repeat(64)}`);
  await expect(
    page.getByRole("heading", { name: "Record not found" }),
  ).toBeVisible();
  await page.goto("/explorer/block/24");
  await expect(
    page.getByText("No transfers in this block selection."),
  ).toBeVisible();
  const response = await request.get(
    "/api/explorer?resource=blocks&before=bad",
  );
  expect(response.status()).toBe(400);
  await page.goto(`/explorer/search?q=${"f".repeat(64)}`);
  await expect(
    page.getByText("Valid address; no confirmed account state"),
  ).toBeVisible();
  await expect(page.getByText("Demonstration mode", {exact:true})).toBeVisible();
});
test("disconnected and malformed node states", async ({ page }) => {
  await page.route("**/api/explorer?*", (route) =>
    route.fulfill({
      json: {
        ok: false,
        kind: "offline",
        mode: "live",
        message: "Cannot read the node. Check that it is running, then retry.",
      },
    }),
  );
  await page.goto("/explorer");
  await expect(
    page.getByRole("heading", { name: "Node offline" }).first(),
  ).toBeVisible();
  await expect(
    page.getByText("Node unavailable", { exact: true }),
  ).toBeVisible();
  await page.unroute("**/api/explorer?*");
  await page.route("**/api/explorer?*", (route) =>
    route.fulfill({
      json: {
        ok: false,
        kind: "invalid",
        mode: "live",
        message:
          "The node returned data that does not match the RubiKChain API.",
      },
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Data unavailable" }).first(),
  ).toBeVisible();
});
test("polling reconnects after an offline read and announces a changed tip", async ({
  page,
}) => {
  await page.goto("/explorer");
  await expect(page.getByText("Demo adapter", { exact: true })).toBeVisible();
  await page.clock.install();
  await page.route("**/api/explorer?resource=status", (route) =>
    route.fulfill({
      json: {
        ok: false,
        kind: "offline",
        mode: "live",
        message: "Node temporarily disconnected.",
      },
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText("Node unavailable", { exact: true }),
  ).toBeVisible();
  await page.unroute("**/api/explorer?resource=status");
  await page.clock.runFor(12000);
  await expect(page.getByText("Demo adapter", { exact: true })).toBeVisible();
  await page.route("**/api/explorer?resource=status", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.tip = "f".repeat(64);
    json.data.height = "25";
    await route.fulfill({ response, json });
  });
  await page.clock.runFor(12000);
  await expect(page.getByText(/Chain tip changed/)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Observations differ" }),
  ).toBeVisible();
});
test("desktop and mobile screenshots, overflow and accessibility", async ({
  page,
}) => {
  await mkdir("docs/screenshots", { recursive: true });
  for (const [name, width, height] of [
    ["desktop", 1440, 1050],
    ["mobile", 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/explorer");
    await expect(
      page.getByRole("link", { name: "24", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".scan-chart .recharts-surface")).toBeVisible();
    await expect(
      page.getByText("4 transfers in this sample", { exact: true }),
    ).toBeVisible();
    const overflow = await page.evaluate(() => ({
      ok: document.documentElement.scrollWidth <= innerWidth,
      width: innerWidth, actual: document.documentElement.scrollWidth,
      elements: Array.from(document.querySelectorAll("body *")).filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map(el => ({tag:el.tagName, text:el.textContent?.slice(0,80), parent:el.parentElement?.className, cls:el.className, right:el.getBoundingClientRect().right})),
    }));
    expect(overflow.ok, JSON.stringify(overflow)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({
      path: `docs/screenshots/${name}.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
});
