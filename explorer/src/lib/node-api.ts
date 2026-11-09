import { z } from "zod";
// Server-side adapter: never accepts a destination URL from browser input.
export type Result<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      kind: "offline" | "invalid" | "missing" | "busy" | "reorg";
      message: string;
    };
type RecordValue = Record<string, unknown>;
export type Snapshot = { tip: string; tip_height: string };
export type Status = {
  initial_difficulty_bits?: number;
  difficulty_policy?: "fixed" | "epoch_60_v1";
  next_target?: string;
  next_work?: string;
  last_timestamp?: string | null;
  target_block_seconds?: number | null;
  chain_id: string;
  genesis: string;
  height: string;
  tip: string;
  chainwork: string;
  state_root: string;
  difficulty_bits: number;
  pending: number;
  peers: number;
};
export type Transfer = {
  id: string;
  chain_id: string;
  sender: string;
  recipient: string;
  amount: string;
  fee: string;
  nonce: string;
  signature: string;
};
export type BlockSummary = {
  timestamp?: string;
  id: string;
  height: string;
  parent: string;
  miner: string;
  nonce: string;
  target: string;
  transaction_count: string;
  transaction_root: string;
  state_root: string;
  chain_id: string;
};
export type Block = BlockSummary &
  Snapshot & { canonical: boolean; transactions: Transfer[] };
export type BlockPage = Snapshot & {
  items: BlockSummary[];
  next_before: string | null;
};
export type Account = Snapshot & {
  locked_rewards?: string;
  address: string;
  exists: boolean;
  balance: string;
  nonce: string;
};
export type Transaction = Snapshot & {
  transaction: Transfer;
  status: "pending" | "confirmed";
  block?: string;
  height?: string;
  confirmations?: string;
};
const U64 = BigInt("18446744073709551615");
const U128 = BigInt("340282366920938463463374607431768211455");
export function isHash(value: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(value);
}
export function isHeight(value: string): boolean {
  return /^(0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value) <= U64;
}
function object(value: unknown): RecordValue {
  return z.record(z.string(), z.unknown()).parse(value);
}
function string(value: unknown): string {
  return z.string().parse(value);
}
function hash(value: unknown): string {
  const s = string(value);
  if (!isHash(s)) throw new Error("Invalid hash");
  return s.toLowerCase();
}
function integer(value: unknown, max = U64): string {
  const s = string(value);
  if (!/^(0|[1-9][0-9]{0,38})$/.test(s) || BigInt(s) > max)
    throw new Error("Invalid integer");
  return s;
}
function count(value: unknown, max: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > max
  )
    throw new Error("Invalid count");
  return value;
}
function bool(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Invalid boolean");
  return value;
}
function snapshot(v: RecordValue): Snapshot {
  return { tip: hash(v.tip), tip_height: integer(v.tip_height) };
}
function array<T>(value: unknown, max: number, parse: (v: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max)
    throw new Error("Invalid array");
  return value.map(parse);
}
export function parseStatus(value: unknown): Status {
  const v = object(value);
  let timing: Partial<Status> = {};
  if (v.difficulty_policy !== undefined) {
    const policy = z.enum(["fixed", "epoch_60_v1"]).parse(v.difficulty_policy);
    const target = hash(v.next_target), work = integer(v.next_work, U128);
    if (BigInt(work) !== (1n << 256n) / (BigInt(`0x${target}`) + 1n)) throw new Error("Invalid target/work");
    if (v.initial_difficulty_bits !== v.difficulty_bits || (policy === "fixed" ? v.last_timestamp !== null || v.target_block_seconds !== null : v.target_block_seconds !== 60)) throw new Error("Invalid timing policy");
    timing = { initial_difficulty_bits: count(v.initial_difficulty_bits, 24), difficulty_policy: policy, next_target: target, next_work: work, last_timestamp: policy === "fixed" ? null : integer(v.last_timestamp), target_block_seconds: policy === "fixed" ? null : 60 };
  }
  return {
    ...timing,
    chain_id: integer(v.chain_id),
    genesis: hash(v.genesis),
    height: integer(v.height),
    tip: hash(v.tip),
    chainwork: integer(v.chainwork, U128),
    state_root: hash(v.state_root),
    difficulty_bits: count(v.difficulty_bits, 24),
    pending: count(v.pending, 4096),
    peers: count(v.peers, 32),
  };
}
function transfer(value: unknown): Transfer {
  const v = object(value);
  const signature = string(v.signature);
  if (!/^[0-9a-f]{128}$/i.test(signature)) throw new Error("Invalid signature");
  return {
    id: hash(v.id),
    chain_id: integer(v.chain_id),
    sender: hash(v.sender),
    recipient: hash(v.recipient),
    amount: integer(v.amount),
    fee: integer(v.fee),
    nonce: integer(v.nonce),
    signature,
  };
}
function summary(value: unknown): BlockSummary {
  const v = object(value);
  const transaction_count = integer(v.transaction_count);
  if (BigInt(transaction_count) > BigInt(1024))
    throw new Error("Too many transfers");
  return {
    id: hash(v.id),
    height: integer(v.height),
    ...(v.timestamp !== undefined ? { timestamp: integer(v.timestamp) } : {}),
    parent: hash(v.parent),
    miner: hash(v.miner),
    nonce: integer(v.nonce),
    target: hash(v.target),
    transaction_count,
    transaction_root: hash(v.transaction_root),
    state_root: hash(v.state_root),
    chain_id: integer(v.chain_id),
  };
}
export function parsePage(value: unknown): BlockPage {
  const v = object(value);
  const items = array(v.items, 20, summary);
  const next_before = v.next_before === null ? null : integer(v.next_before);
  const snap = snapshot(v);
  for (let i = 0; i < items.length; i++) {
    if (
      BigInt(items[i].height) > BigInt(snap.tip_height) ||
      items[i].height === "0" ||
      (i > 0 &&
        BigInt(items[i - 1].height) - BigInt(1) !== BigInt(items[i].height))
    )
      throw new Error("Invalid block order");
  }
  if (
    next_before !== null &&
    (!items.length ||
      next_before !== items[items.length - 1].height ||
      next_before === "1")
  )
    throw new Error("Invalid pagination cursor");
  return { ...snap, items, next_before };
}
export function parseBlock(value: unknown): Block {
  const v = object(value);
  const block = summary(v);
  const transactions = array(v.transactions, 1024, transfer);
  if (String(transactions.length) !== block.transaction_count)
    throw new Error("Invalid transaction count");
  return {
    ...block,
    ...snapshot(v),
    canonical: bool(v.canonical),
    transactions,
  };
}
export function parseAccount(value: unknown): Account {
  const v = object(value);
  return {
    ...snapshot(v),
    ...(v.locked_rewards !== undefined ? { locked_rewards: integer(v.locked_rewards) } : {}),
    address: hash(v.address),
    exists: bool(v.exists),
    balance: integer(v.balance),
    nonce: integer(v.nonce),
  };
}
export type PoolSnapshot = Snapshot & { items: Transfer[]; total: number; bytes: string; truncated: boolean };
export function parsePool(value: unknown): PoolSnapshot {
  const v = object(value);
  const items = array(v.items, 20, transfer);
  const total = count(v.total, 4096), bytes = integer(v.bytes), truncated = bool(v.truncated);
  if (items.length > total || truncated !== (items.length < total) || (total > 0 && !items.length)) throw new Error("Invalid mempool counts");
  const ids = new Set<string>();
  items.forEach((item, index) => {
    if (ids.has(item.id)) throw new Error("Duplicate pending transfer");
    ids.add(item.id);
    const previous = items[index - 1];
    if (previous && (previous.sender > item.sender || (previous.sender === item.sender && BigInt(previous.nonce) >= BigInt(item.nonce)))) throw new Error("Invalid mempool order");
  });
  return { ...snapshot(v), items, total, bytes, truncated };
}
export function parseTransaction(value: unknown): Transaction {
  const v = object(value);
  const base = { ...snapshot(v), transaction: transfer(v.transaction) };
  if (v.status === "pending") return { ...base, status: "pending" };
  if (v.status !== "confirmed") throw new Error("Invalid transaction status");
  const height = integer(v.height),
    confirmations = integer(v.confirmations);
  if (
    BigInt(height) > BigInt(base.tip_height) ||
    BigInt(confirmations) !==
      BigInt(base.tip_height) - BigInt(height) + BigInt(1)
  )
    throw new Error("Invalid confirmation count");
  return {
    ...base,
    status: "confirmed",
    block: hash(v.block),
    height,
    confirmations,
  };
}
export type AddressHistory = Snapshot & {
  address: string | null; snapshot: string; snapshot_height: string;
  items: (Transaction & { index: string })[]; next_cursor: string | null;
};
export function isHistoryCursor(value: string): boolean {
  const parts = value.split(":");
  return parts.length === 3 && isHash(parts[0]) && isHeight(parts[1]) && parts[1] !== "0" && /^(0|[1-9][0-9]{0,3})$/.test(parts[2]) && Number(parts[2]) < 1024;
}
export function parseHistory(value: unknown): AddressHistory {
  return parseTransferPage(value, false);
}
export function parseFeed(value: unknown): AddressHistory {
  return parseTransferPage(value, true);
}
function parseTransferPage(value: unknown, global: boolean): AddressHistory {
  const v = object(value), snap = snapshot(v);
  const address = global && v.address === null ? null : hash(v.address);
  if (global && address !== null) throw new Error("Expected global transfer page");
  const anchor = hash(v.snapshot), height = integer(v.snapshot_height);
  if (BigInt(height) > BigInt(snap.tip_height)) throw new Error("Future snapshot");
  const items = array(v.items, 20, item => {
    const raw = object(item);
    const tx = parseTransaction({ ...raw, ...snap });
    const index = integer(raw.index);
    if (tx.status !== "confirmed" || tx.height === "0" || BigInt(tx.height!) > BigInt(height) || BigInt(index) >= BigInt(1024) || (address !== null && tx.transaction.sender !== address && tx.transaction.recipient !== address)) throw new Error("Invalid history item");
    return { ...tx, index };
  });
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (seen.has(item.transaction.id)) throw new Error("Duplicate transfer");
    seen.add(item.transaction.id);
    if (i && (BigInt(items[i-1].height!) < BigInt(item.height!) || (items[i-1].height === item.height && BigInt(items[i-1].index) <= BigInt(item.index)))) throw new Error("Invalid history order");
  });
  const next_cursor = v.next_cursor === null ? null : string(v.next_cursor);
  const last = items.at(-1);
  if (next_cursor !== null && (!last || !isHistoryCursor(next_cursor) || next_cursor !== `${anchor}:${last.height}:${last.index}`)) throw new Error("Invalid history cursor");
  return { ...snap, address, snapshot: anchor, snapshot_height: height, items, next_cursor };
}
export async function request<T>(
  path: string,
  parse: (value: unknown) => T,
  options: {
    base?: string;
    fetcher?: typeof fetch;
    timeout?: number;
    signal?: AbortSignal;
  } = {},
): Promise<Result<T>> {
  let base: URL;
  try {
    base = new URL(
      options.base ?? process.env.RUBIK_NODE_URL ?? "http://127.0.0.1:42001",
    );
    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash ||
      !path.startsWith("/v1/")
    )
      throw new Error();
  } catch {
    return {
      ok: false,
      kind: "invalid",
      message: "Node connection configuration is invalid.",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout ?? 4000);
  try {
    const response = await (options.fetcher ?? fetch)(new URL(path, base), {
      cache: "no-store",
      signal: options.signal
        ? AbortSignal.any([controller.signal, options.signal])
        : controller.signal,
      redirect: "error",
      headers: { Accept: "application/json" },
    });
    if (response.status === 409)
      return { ok: false, kind: "reorg", message: "The history snapshot was reorganized. Start again from the latest history." };
    if (response.status === 404)
      return {
        ok: false,
        kind: "missing",
        message:
          "Not found on this node. A transaction may be absent after a reorganization or restart.",
      };
    if (response.status === 429 || response.status === 503)
      return {
        ok: false,
        kind: "busy",
        message: "The node is busy or unavailable. Try again shortly.",
      };
    if (!response.ok)
      return {
        ok: false,
        kind: "invalid",
        message: "The node rejected this read request.",
      };
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing response");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2 * 1024 * 1024) throw new Error("Response too large");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    try {
      return {
        ok: true,
        data: parse(JSON.parse(new TextDecoder().decode(bytes))),
      };
    } catch {
      return {
        ok: false,
        kind: "invalid",
        message:
          "The node returned data that does not match the RubiKChain API.",
      };
    }
  } catch {
    return {
      ok: false,
      kind: "offline",
      message: "Cannot read the node. Check that it is running, then retry.",
    };
  } finally {
    clearTimeout(timer);
  }
}
