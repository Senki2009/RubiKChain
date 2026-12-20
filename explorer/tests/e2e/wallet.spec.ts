import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const address = "a17c8e24d6b9503f".repeat(4);
const recipient = "b29d7f35e8c0614a".repeat(4);

test("English wallet keeps exact amounts and translates validation, review and offline states", async ({ page }) => {
  await page.goto("/wallet?lang=en");
  await expect(page.locator(".wallet")).toHaveAttribute("lang", "en");
  await page.getByRole("button", { name: "Watch address", exact: true }).click();
  await expect(page.locator("#address-error")).toContainText("64 hexadecimal characters");
  await page.getByRole("button", { name: "Open demo address" }).click();
  await expect(page.locator(".w-balance")).toHaveText("1248.75012345");
  await page.locator("#recipient").fill(recipient);
  await page.locator("#amount").fill("0.000000001");
  await page.getByRole("button", { name: "Review transfer", exact: true }).click();
  await expect(page.locator(".w-transfer [role=alert]")).toContainText("8 decimal places");
  await page.locator("#amount").fill("0.00000001");
  await page.getByRole("button", { name: "Review transfer", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review transfer", exact: true })).toBeFocused();
  await expect(page.locator(".w-total")).toContainText("0.00001001");
  await expect(page.getByRole("button", { name: "Sending unavailable" })).toBeDisabled();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.locator("body").innerText()).not.toMatch(/[А-Яа-яЁё]/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  await page.locator("#scenario").selectOption("offline");
  await expect(page.locator(".w-error-panel")).toContainText("simulated connection loss");
  expect(await page.locator("body").innerText()).not.toMatch(/[А-Яа-яЁё]/);
  await page.getByRole("link", { name: "RU — Switch to Russian" }).click();
  await expect(page.locator(".wallet")).toHaveAttribute("lang", "ru");
  await expect(page.getByRole("button", { name: "Сменить адрес" })).toBeVisible();
  await expect(page.locator("#watch-address")).toHaveValue(address);
});

test("wallet: watch, exact amounts, receive, review and failure recovery", async ({
  page,
  context,
}) => {
  const mutations: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") mutations.push(request.url());
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/wallet");
  await expect(
    page.getByRole("heading", { name: "Начните с публичного адреса" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Подключить адрес" }).click();
  await expect(page.locator("#address-error")).toContainText("64");
  await page.getByRole("button", { name: "Открыть демоадрес" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Загрузка демонстрационных" }),
  ).toBeVisible();
  await expect(page.locator(".w-balance")).toHaveText("1248.75012345");
  await expect(page.locator(".w-locked-value")).toHaveText("300.00000000");
  await expect(page.locator(".w-receive svg").first()).toHaveAttribute(
    "role",
    "img",
  );
  await page.getByRole("button", { name: "Копировать адрес" }).click();
  await expect(page.locator(".w-copy-status")).toHaveText("Адрес скопирован.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    address,
  );
  await page.getByRole("button", { name: "Ожидают", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody")).toContainText("Ожидает");
  await page.getByRole("button", { name: "Все", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.locator("#recipient").fill(recipient);
  await page.locator("#amount").fill("1248.75012345");
  await page.getByRole("button", { name: "Проверить перевод" }).click();
  await expect(page.locator(".w-transfer [role=alert]")).toContainText(
    "Недостаточно",
  );
  await page.locator("#amount").fill("0.000000001");
  await page.getByRole("button", { name: "Проверить перевод" }).click();
  await expect(page.locator(".w-transfer [role=alert]")).toContainText(
    "8 знаков",
  );
  await page.locator("#amount").fill("0.00000001");
  await page.getByRole("button", { name: "Проверить перевод" }).click();
  await expect(
    page.getByRole("heading", { name: "Проверьте перевод" }),
  ).toBeFocused();
  await expect(page.locator(".w-total")).toContainText("0.00001001");
  await expect(
    page.getByRole("button", { name: "Отправка недоступна" }),
  ).toBeDisabled();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  await expect(page.locator("#amount")).toHaveValue("0.00000001");
  await page.locator("#scenario").selectOption("offline");
  await expect(
    page.getByRole("alert").filter({ hasText: "Узел недоступен" }),
  ).toBeVisible();
  await expect(page.locator(".w-balance")).toHaveText("—");
  await expect(
    page.getByRole("button", { name: "Проверить перевод" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Повторить с обычным ответом" })
    .click();
  await expect(page.locator(".w-balance")).toHaveText("1248.75012345");
  await page.locator("#scenario").selectOption("error");
  await expect(page.locator(".w-error-panel")).toContainText("ошибки ответа");
  await page.locator("#watch-address").fill(recipient);
  await page.locator("#scenario").selectOption("ready");
  await page.getByRole("button", { name: "Сменить адрес" }).click();
  await expect(page.locator(".w-balance")).toHaveText("0.00000000");
  await expect(page.locator(".w-address")).toHaveText(recipient);
  await expect(page.locator("tbody")).toContainText("нет переводов");
  await page.getByRole("button", { name: "Отключить", exact: true }).click();
  await expect(page.locator(".w-address")).toHaveCount(0);
  expect(mutations).toEqual([]);
});

test("wallet screenshots and accessibility at desktop and mobile sizes", async ({
  page,
}) => {
  await page.goto("/wallet");
  await page.getByRole("button", { name: "Открыть демоадрес" }).click();
  await expect(page.locator(".w-balance")).toHaveText("1248.75012345");
  for (const [name, width] of [
    ["desktop", 1440],
    ["mobile", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({
      path: `test-results/wallet-${name}.png`,
      fullPage: true,
    });
  }
});
