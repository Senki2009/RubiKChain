import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes, createPrivateKey, sign } from "node:crypto";

const root = resolve(".."), binary = resolve(root, "target/debug/rubik-node.exe");
const nodeUrl = "http://127.0.0.1:42141";
const miner = "8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c";
const recipient = "b".repeat(64), token = randomBytes(32).toString("hex");
let node: ChildProcess;
let exited: Promise<unknown>;
async function rpc(path: string, body?: unknown, control = false) {
  const response = await fetch(nodeUrl + path, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { "Content-Type": "application/json", ...(control ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(5000) });
  expect(response.ok).toBe(true);
  return response.json();
}
test.beforeAll(async () => {
  mkdirSync(resolve(root, "target"), { recursive: true });
  const directory = mkdtempSync(resolve(root, "target/wallet-live-"));
  const spec = JSON.parse(readFileSync(resolve(root, "examples/rubikcoin-testnet.json"), "utf8"));
  spec.difficulty_bits = 1; spec.api_listen = "127.0.0.1:42141"; spec.listen = "/ip4/127.0.0.1/tcp/0";
  const specFile = resolve(directory, "spec.json");
  writeFileSync(specFile, JSON.stringify(spec));
  const nodeDir = resolve(directory, "node");
  execFileSync(binary, ["init-node", specFile, nodeDir], { windowsHide: true });
  const configFile = resolve(nodeDir, "node.json");
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  config.tick_ms = 10; config.run_for_ms = 180000;
  writeFileSync(configFile, JSON.stringify(config));
  node = spawn(binary, ["run", configFile], { windowsHide: true, stdio: "ignore", env: { ...process.env, RUBIK_MINING_CONTROL_TOKEN: token } });
  exited = new Promise(resolve => node.once("exit", resolve));
  await expect.poll(async () => { try { return Number((await rpc("/v1/status")).height); } catch { return 0; } }, {timeout:30000}).toBeGreaterThan(110);
  await rpc("/v1/mining", { enabled: false }, true);
});
test.afterAll(async () => { if (node?.exitCode === null) node.kill(); await exited; });

test("real RubikCoin node: matured rewards, pending transfer, confirmation, unknown address and offline recovery", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto("/wallet");
  expect((await page.request.post("/api/wallet/transfer", {data:{action:"prepare"}})).status()).toBe(403);
  expect((await page.request.post("/api/wallet/transfer", {headers:{Origin:"https://unrelated.invalid"},data:{action:"prepare"}})).status()).toBe(403);
  await expect(page.getByText("Данные подключённого узла", {exact:true})).toBeVisible();
  await expect(page.getByRole("button", {name:"Открыть демоадрес"})).toHaveCount(0);
  await page.locator("#watch-address").fill(miner);
  await page.getByRole("button", {name:"Подключить адрес"}).click();
  const account = await rpc(`/v1/accounts/${miner}`);
  const amount = (v: string) => `${BigInt(v)/100000000n}.${(BigInt(v)%100000000n).toString().padStart(8,"0")}`;
  await expect(page.locator(".w-balance")).toHaveText(amount(account.balance));
  await expect(page.locator(".w-locked-value")).toHaveText(amount(account.locked_rewards));
  await page.getByRole("button", {name:"Приостановить обновление"}).click();
  // Public fixture seed only. The browser never receives a signing key.
  const key = createPrivateKey({key:Buffer.concat([Buffer.from("302e020100300506032b657004220420","hex"),Buffer.alloc(32,1)]),format:"der",type:"pkcs8"});
  const le = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
  const bytes = Buffer.concat([Buffer.from("rubik/tx/v1"),le(2026110301n),Buffer.from(miner,"hex"),Buffer.from(recipient,"hex"),le(123456789n),le(1n),le(BigInt(account.nonce))]);
  await page.getByRole("button", {name:"Подготовить перевод",exact:true}).click();
  await page.locator("#live-recipient").fill(recipient);
  await page.locator("#live-amount").fill("1.23456789");
  await page.getByRole("button", {name:"Проверить и подготовить"}).click();
  await expect(page.getByRole("button", {name:"Скачать request.json"})).toBeVisible();
  await page.locator("#signed-file").setInputFiles({name:"private.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({private_key:"never transmit"}))});
  await expect(page.locator(".w-transfer [role=alert]")).toContainText("Не загружайте");
  const signedFile = {chain_id:"2026110301",sender:miner,recipient,amount:"123456789",fee:"1",nonce:account.nonce,signature:sign(null,bytes,key).toString("hex")};
  await page.locator("#signed-file").setInputFiles({name:"signed.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(signedFile))});
  await expect(page.getByText(/Подпись проверена/)).toBeVisible();
  for (const [name,width] of [["desktop",1440],["mobile",390]] as const) {
    await page.setViewportSize({width,height:1000});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
    await page.screenshot({path:`test-results/wallet-send-${name}.png`,fullPage:true});
  }
  await page.getByRole("button", {name:"Подтвердить и отправить"}).click();
  await expect(page.getByText("Узел принял перевод в mempool. Это ещё не подтверждение.")).toBeVisible();
  await page.getByRole("button", {name:"Закрыть подготовку"}).click();
  await page.getByRole("button", {name:"Обновить данные",exact:true}).click();
  await expect(page.locator("tbody")).toContainText("Ожидает");
  await expect(page.locator(".w-balance")).toHaveText(amount(account.balance));
  await rpc("/v1/mining", {enabled:true}, true);
  await expect.poll(async () => Number((await rpc(`/v1/accounts/${recipient}`)).balance)).toBe(123456789);
  await rpc("/v1/mining", {enabled:false}, true);
  await page.getByRole("button", {name:"Обновить данные",exact:true}).click();
  await expect(page.locator("tbody")).toContainText("Подтверждён");
  await expect(page.locator("tbody")).not.toContainText("Ожидает");
  for (const [name,width] of [["desktop",1440],["mobile",390]] as const) {
    await page.setViewportSize({width,height:1000});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
    await page.screenshot({path:`test-results/wallet-live-${name}.png`,fullPage:true});
  }
  await page.locator("#watch-address").fill("9".repeat(64));
  await page.getByRole("button", {name:"Сменить адрес"}).click();
  await expect(page.locator(".w-balance")).toHaveText("0.00000000");
  await expect(page.getByText(/Адрес ещё не создан/)).toBeVisible();
  await page.route("**/api/wallet?**", route => route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({message:"Узел недоступен. Повторите загрузку."})}));
  await page.getByRole("button", {name:"Обновить данные",exact:true}).click();
  await expect(page.locator(".w-error-panel")).toContainText("Узел недоступен");
  await expect(page.locator(".w-balance")).toHaveText("—");
  await page.unroute("**/api/wallet?**");
  await page.getByRole("button", {name:"Обновить данные",exact:true}).first().click();
  await expect(page.locator(".w-balance")).toHaveText("0.00000000");
  await page.goto(`/explorer/address/${recipient}`);
  await expect(page.getByText("1.23456789 RubikCoin", {exact:true}).first()).toBeVisible();
  await expect(page.getByText("42,000,000.00000000 RubikCoin", {exact:true})).toBeVisible();
  await page.goto("/mining");
  await expect(page.getByText("RubikCoin · test network · 8 decimals", {exact:true})).toBeVisible();
  await expect(page.getByText("10.00000000 RubikCoin", {exact:true})).toBeVisible();
  for (const [name,width] of [["desktop",1440],["mobile",390]] as const) {
    await page.setViewportSize({width,height:1000});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
    await page.screenshot({path:`test-results/coin-mining-${name}.png`,fullPage:true});
  }
  expect(errors).toEqual([]);
});
