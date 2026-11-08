import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseAmount,
  formatAmount,
  normalizeAddress,
  reviewTransfer,
} from "../src/lib/wallet.ts";
import {
  DEMO_ADDRESS,
  DEMO_RECIPIENT,
  walletDemoAdapter,
} from "../src/lib/wallet-demo.ts";

test("RubikCoin amounts preserve every atom beyond Number.MAX_SAFE_INTEGER", () => {
  for (const value of [
    "0.00000000",
    "0.00000001",
    "1.00000000",
    "9007199254740993.12345678",
  ])
    assert.equal(formatAmount(parseAmount(value)), value);
  assert.equal(parseAmount("0,00000001"), 1n);
  assert.equal(parseAmount("0.1") + parseAmount("0.2"), 30000000n);
  for (const value of [
    "-1",
    "1.000000001",
    "1e8",
    "NaN",
    "Infinity",
    "",
    ".1",
    "1,2.3",
    "01",
    "1.",
  ])
    assert.throws(() => parseAmount(value));
});

test("review validates public addresses, zero, precision and total including fees", () => {
  assert.equal(
    normalizeAddress(` ${DEMO_ADDRESS.toUpperCase()} `),
    DEMO_ADDRESS,
  );
  assert.throws(() => normalizeAddress("a".repeat(63)));
  assert.throws(() => normalizeAddress("g".repeat(64)));
  const review = reviewTransfer(
    DEMO_ADDRESS,
    DEMO_RECIPIENT,
    "0.00000001",
    "0.00000001",
    2n,
  );
  assert.equal(review.total, 2n);
  assert.throws(() =>
    reviewTransfer(
      DEMO_ADDRESS,
      DEMO_RECIPIENT,
      "0.00000001",
      "0.00000001",
      1n,
    ),
  );
  assert.throws(() =>
    reviewTransfer(DEMO_ADDRESS, DEMO_RECIPIENT, "0", "0", 2n),
  );
  assert.throws(() =>
    reviewTransfer(
      DEMO_ADDRESS,
      DEMO_ADDRESS.toUpperCase(),
      "1",
      "0",
      200000000n,
    ),
  );
  assert.throws(() =>
    reviewTransfer(DEMO_ADDRESS, DEMO_RECIPIENT, "1", "-1", 200000000n),
  );
  assert.throws(() =>
    reviewTransfer(
      DEMO_ADDRESS,
      DEMO_RECIPIENT,
      "1.000000001",
      "0",
      200000000n,
    ),
  );
});

test("demo isolates fixtures by address and never masks failures as zero balances", async () => {
  const signal = new AbortController().signal;
  const data = await walletDemoAdapter.read(DEMO_ADDRESS, "ready", signal);
  assert.equal(data.available, 124875012345n);
  assert.equal(data.lockedRewards, 30000000000n);
  assert.deepEqual(
    new Set(data.transfers.map((tx) => tx.status)),
    new Set(["pending", "confirmed"]),
  );
  const empty = await walletDemoAdapter.read(DEMO_RECIPIENT, "ready", signal);
  assert.equal(empty.available, 0n);
  assert.deepEqual(empty.transfers, []);
  await assert.rejects(
    walletDemoAdapter.read(DEMO_ADDRESS, "offline", signal),
    /недоступен/,
  );
  await assert.rejects(
    walletDemoAdapter.read(DEMO_ADDRESS, "error", signal),
    /ошибки ответа/,
  );
  const controller = new AbortController();
  const pending = walletDemoAdapter.read(
    DEMO_ADDRESS,
    "ready",
    controller.signal,
  );
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(
    walletDemoAdapter.read(DEMO_ADDRESS, "ready", controller.signal),
    { name: "AbortError" },
  );
});
