// Synthetic fixtures. Never used as a fallback for a failed live request.
import { createHash } from "node:crypto";
const hex = (value: number) =>
  createHash("sha256").update(`rubikscan-synthetic-${value}`).digest("hex");
export const demoAddress = hex(101);
const tip = hex(24);
const snapshot = { tip, tip_height: "24" };
const transfers = (height: number) =>
  height % 4 === 0
    ? []
    : [
        {
          id: hex(1000 + height),
          chain_id: "42",
          sender: demoAddress,
          recipient: hex(102),
          amount:
            height === 23 ? "18446744073709500000" : String(height * 10500),
          fee: "10",
          nonce: String(height - 1),
          signature: "ab".repeat(64),
        },
      ];
const blocks = Array.from({ length: 24 }, (_, i) => {
  const height = 24 - i;
  return {
    id: hex(height),
    height: String(height),
    parent: hex(height - 1),
    miner: hex(103),
    nonce: String(height * 316),
    target: "0" + "f".repeat(63),
    transaction_count: String(transfers(height).length),
    transaction_root: hex(2000 + height),
    state_root: hex(3000 + height),
    chain_id: "42",
  };
});
export function demoRead(path: string): unknown | null {
  const url = new URL(path, "http://demo.local");
  if (url.pathname === "/v1/monetary") return { ...snapshot, policy: "legacy_fees_only", asset: null, decimals: null, next_subsidy: "0" };
  if (url.pathname === "/v1/mempool") return { ...snapshot, items: transfers(25), total: 1, bytes: "512", truncated: false };
  if (url.pathname === "/v1/status")
    return {
      chain_id: "42",
      genesis: hex(0),
      height: "24",
      tip,
      chainwork: "384",
      state_root: hex(3024),
      difficulty_bits: 4,
      initial_difficulty_bits: 4, difficulty_policy: "fixed", next_target: "0" + "f".repeat(63), next_work: "16", last_timestamp: null, target_block_seconds: null,
      pending: 1,
      peers: 2,
    };
  if (url.pathname === "/v1/blocks") {
    const before = BigInt(url.searchParams.get("before") ?? "25");
    const items = blocks.filter((b) => BigInt(b.height) < before).slice(0, 10);
    return {
      ...snapshot,
      items,
      next_before:
        items.length && items.at(-1)!.height !== "1"
          ? items.at(-1)!.height
          : null,
    };
  }
  const id = url.pathname.split("/").at(-1)!;
  if (url.pathname.startsWith("/v1/blocks/")) {
    const block = blocks.find((b) => b.id === id || b.height === id);
    return block
      ? {
          ...block,
          ...snapshot,
          canonical: true,
          transactions: transfers(Number(block.height)),
        }
      : null;
  }
  if (url.pathname === "/v1/transactions" || (url.pathname.startsWith("/v1/accounts/") && url.pathname.endsWith("/transactions"))) {
    const address = url.pathname === "/v1/transactions" ? null : url.pathname.split("/")[3];
    const cursor = url.searchParams.get("cursor");
    const before = cursor ? BigInt(cursor.split(":")[1]) : BigInt(25);
    const rows = blocks.filter(b => BigInt(b.height) < before).flatMap(b => transfers(Number(b.height)).filter(t => address === null || t.sender === address || t.recipient === address).map(t => ({ transaction: t, status: "confirmed", block: b.id, height: b.height, index: "0", confirmations: String(25 - Number(b.height)) })));
    const items = rows.slice(0, 10), last = items.at(-1);
    return { ...snapshot, address, snapshot: tip, snapshot_height: "24", items, next_cursor: rows.length > 10 && last ? `${tip}:${last.height}:0` : null };
  }
  if (url.pathname.startsWith("/v1/accounts/"))
    return {
      ...snapshot,
      address: id,
      exists: [hex(101), hex(102), hex(103)].includes(id),
      balance: id === demoAddress ? "18446744073709551615" : "0",
      nonce: "18",
    };
  if (url.pathname.startsWith("/v1/transactions/")) {
    if (id === transfers(25)[0].id) return { ...snapshot, transaction: transfers(25)[0], status: "pending" };
    const block = blocks.find((b) =>
      transfers(Number(b.height)).some((t) => t.id === id),
    );
    return block
      ? {
          ...snapshot,
          transaction: transfers(Number(block.height))[0],
          status: "confirmed",
          block: block.id,
          height: block.height,
          confirmations: String(25 - Number(block.height)),
        }
      : null;
  }
  return null;
}
