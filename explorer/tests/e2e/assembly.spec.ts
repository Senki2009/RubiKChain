import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

test("Blender assembly rotates, turns a layer, resets and fits mobile", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto("/");
  const canvas = page.locator(".assembly-canvas");
  await expect(canvas).toHaveAttribute("data-ready", "true");
  await expect(page.locator(".cube-faces")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  const initial = await canvas.screenshot();
  await page.screenshot({ path: info.outputPath("desktop.png"), fullPage: true });
  await canvas.press("ArrowRight");
  expect((await canvas.screenshot()).equals(initial)).toBe(false);
  await canvas.press("Home");
  await expect.poll(async () => (await canvas.screenshot()).equals(initial)).toBe(true);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 320, box.y + 260, { steps: 6 });
  await page.mouse.up();
  expect((await canvas.screenshot()).equals(initial)).toBe(false);
  await page.getByRole("button", { name: "Reset view" }).click();
  await page.getByRole("button", { name: "Execution" }).click();
  const horizontal = await canvas.screenshot();
  expect(horizontal.equals(initial)).toBe(false);
  await page.getByRole("button", { name: "Turn red layer" }).click();
  await expect.poll(async () => (await canvas.screenshot()).equals(horizontal)).toBe(false);
  await page.getByRole("button", { name: "Reset view" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath("mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("SVG controls survive an unavailable GLB", async ({ page }) => {
  const failed = page.waitForEvent("requestfailed", req => req.url().endsWith("state-assembly.glb"));
  await page.route("**/state-assembly.glb", route => route.abort());
  await page.goto("/");
  await failed;
  await page.getByRole("button", { name: "Commitment" }).click();
  await expect(page.locator(".cube-faces")).toBeVisible();
  await expect(page.getByText("Record the result")).toBeVisible();
});

test("touch drag orbits the model", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, hasTouch: true, viewport: { width: 390, height: 844 } });
  await page.goto("/");
  const canvas = page.locator(".assembly-canvas");
  await expect(canvas).toHaveAttribute("data-ready", "true");
  await canvas.scrollIntoViewIfNeeded();
  const session = await page.context().newCDPSession(page);
  const start = await canvas.screenshot();
  const box = (await canvas.boundingBox())!;
  const point = { x: box.x + 100, y: box.y + 120 };
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...point, x: point.x + 95 }] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  expect((await canvas.screenshot()).equals(start)).toBe(false);
  await page.close();
});

test("without WebGL the diagram remains interactive", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {value: () => null}); });
  await page.goto("/");
  await page.getByRole("button", { name: "Execution" }).click();
  await expect(page.getByText("Update the balances")).toBeVisible();
  await expect(page.locator(".cube-faces")).toBeVisible();
});
