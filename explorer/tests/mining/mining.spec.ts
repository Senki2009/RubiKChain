import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";

test("read-only proxy, pagination, public filter, copy, theme and accessibility", async ({
  page,
  context,
  request,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const verbs: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/mining")) verbs.push(req.method());
  });
  await page.goto("/mining");
  await expect(page.getByText("Demo Mode", { exact: true })).toBeVisible();
  await expect(page.locator(".m-height-value")).toHaveText("24");
  await page.getByRole("button", { name: "Pause updates" }).click();
  await expect(page.getByText(/Automatic updates paused/)).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(10);
  await page.getByRole("button", { name: "Next block page" }).click();
  await expect(page.locator(".m-page-label")).toContainText("Page 2");
  await expect(page.locator(".m-block-height").first()).toHaveText("14");
  await page.getByRole("button", { name: "Latest", exact: true }).click();
  await expect(page.locator(".m-block-height").first()).toHaveText("24");
  await page.getByRole("button", { name: "Height" }).click();
  await expect(page.locator(".m-block-height").first()).toHaveText("15");
  await page.getByRole("button", { name: /Found by address/ }).click();
  await expect(page.locator("tbody tr")).toHaveCount(10);
  await page.getByRole("button", { name: "Copy miner address" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Address copied" }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^[a-f0-9]{64}$/,
  );
  await page.getByLabel("Public miner address").fill("invalid");
  await page.getByRole("button", { name: "Observe address" }).click();
  await expect(page.locator("#address-error")).toContainText("64 hexadecimal");
  await page.getByLabel("Public miner address").fill("f".repeat(64));
  await page.getByRole("button", { name: "Observe address" }).click();
  await expect(page.getByText("No matching blocks on this page")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Use dark theme" }).click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(verbs.length).toBeGreaterThan(0);
  expect(verbs.every((v) => v === "GET")).toBe(true);
  expect(
    (
      await request.get(
        "/api/mining?resource=blocks&before=18446744073709551616",
      )
    ).status(),
  ).toBe(400);
  expect(
    (await request.get("/api/mining?resource=blocks&before=0")).status(),
  ).toBe(400);
  expect((await request.get("/api/mining?resource=admin")).status()).toBe(400);
  expect((await request.post("/api/mining?resource=status")).status()).toBe(
    405,
  );
});

test("last success survives disconnect and malformed data, recovery is observed", async ({
  page,
}) => {
  await page.goto("/mining");
  await expect(page.locator(".m-height-value")).toHaveText("24");
  await page.route("**/api/mining?*", (route) =>
    route.fulfill({
      status: 503,
      json: { message: "Cannot read the node. Refresh to retry." },
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("Stale data", { exact: true })).toBeVisible();
  await expect(page.locator(".m-height-value")).toHaveText("24");
  await expect(page.locator("tbody tr")).toHaveCount(10);
  await page.route("**/api/mining?*", (route) =>
    route.fulfill({
      json: { mode: "demo", data: { height: 9007199254740992 } },
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText(/Invalid node response/).first()).toBeVisible();
  await expect(page.locator(".m-height-value")).toHaveText("24");
  await page.unroute("**/api/mining?*");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("Stale data", { exact: true })).toHaveCount(0);
  await expect(page.locator(".m-log")).toContainText("connection restored");
});

test("loading, initial offline, empty genesis and exact u64 heights", async ({
  page,
}) => {
  await page.route("**/api/mining?*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({
      status: 503,
      json: { message: "Node unreachable. Refresh to retry." },
    });
  });
  await page.goto("/mining");
  await expect(page.locator(".m-skeleton").first()).toBeVisible();
  await expect(page.getByText("Unable to read the node.")).toBeVisible();
  await expect(
    page.getByText("Block data unavailable", { exact: true }),
  ).toBeVisible();
  await page.unroute("**/api/mining?*");
  const hash = "a".repeat(64);
  await page.route("**/api/mining?*", (route) =>
    route.fulfill({
      json: {
        mode: "demo",
        data: route.request().url().includes("resource=status")
          ? {
              chain_id: "42",
              genesis: hash,
              height: "18446744073709551615",
              tip: hash,
              chainwork: "340282366920938463463374607431768211455",
              state_root: hash,
              difficulty_bits: 4,
              pending: 0,
              peers: 0,
            }
          : { tip: hash, tip_height: "0", items: [], next_before: null },
      },
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator(".m-height-value")).toHaveText(
    "18,446,744,073,709,551,615",
  );
  await expect(
    page.getByText("No blocks to show", { exact: true }),
  ).toBeVisible();
});

test("screenshots: desktop, mobile and dark; no page overflow", async ({
  page,
}) => {
  await mkdir("../.impeccable/review", { recursive: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [name, width] of [
    ["mining-desktop", 1440],
    ["mining-mobile", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/mining");
    await expect(page.locator("tbody tr")).toHaveCount(10);
    await expect(page.locator(".m-height-value")).toHaveText("24");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `../.impeccable/review/${name}.png`,
      fullPage: true,
      animations: "disabled",
    });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await page.screenshot({
    path: "../.impeccable/review/mining-dark.png",
    fullPage: true,
    animations: "disabled",
  });
});
