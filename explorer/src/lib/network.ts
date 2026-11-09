import { z } from "zod";
import { isHash, parseStatus, request, type Result } from "./node-api.ts";
const integer = z.string().regex(/^(0|[1-9][0-9]{0,19})$/).refine(v => BigInt(v) <= 18446744073709551615n);
const snap = { tip: z.string().refine(isHash), tip_height: integer };
const monetary = z.discriminatedUnion("policy", [
  z.object({ ...snap, policy: z.literal("legacy_fees_only"), asset: z.null(), decimals: z.null(), next_subsidy: z.literal("0") }),
  z.object({ ...snap, policy: z.literal("rubik_coin_v1"), asset: z.literal("RubikCoin"), decimals: z.literal(8), max_supply: z.literal("4200000000000000"), minted: integer, locked: integer, next_subsidy: integer, maturity: z.literal("100"), halving_interval: z.literal("2100000") }),
]);
export function parseMonetary(value: unknown) {
  const m = monetary.parse(value);
  if (m.policy === "rubik_coin_v1" && (BigInt(m.minted) > BigInt(m.max_supply) || BigInt(m.locked) > BigInt(m.minted) || BigInt(m.next_subsidy) > 1000000000n)) throw new Error("Invalid emission totals");
  return m;
}
export function parseNetwork(value: unknown) {
  const raw = z.object({ status: z.unknown(), monetary: z.unknown() }).parse(value);
  const status = parseStatus(raw.status), monetary = parseMonetary(raw.monetary);
  if (status.tip !== monetary.tip || status.height !== monetary.tip_height) throw new Error("Network observation changed");
  return { status, monetary };
}
export type Network = ReturnType<typeof parseNetwork>;
export async function readNetwork(options: Parameters<typeof request>[2] = {}): Promise<Result<Network>> {
  for (let i = 0; i < 2; i++) {
    const [s, m] = await Promise.all([request("/v1/status", parseStatus, options), request("/v1/monetary", parseMonetary, options)]);
    if (!s.ok) return s;
    if (!m.ok) return m;
    if (s.data.tip === m.data.tip && s.data.height === m.data.tip_height) return { ok: true, data: { status: s.data, monetary: m.data } };
  }
  return { ok: false, kind: "reorg", message: "Network metadata changed while reading. Refresh to retry." };
}
/** Always retain units when metadata or record identity cannot be matched. */
export function assetAmount(value: string, network?: Network, identity?: { chainId?: string; tip?: string }) {
  const coin = network?.monetary.policy === "rubik_coin_v1" && (identity?.chainId !== undefined ? identity.chainId === network.status.chain_id : identity?.tip === network?.status.tip);
  const n = BigInt(value);
  return coin ? `${(n / 100000000n).toLocaleString("en-US")}.${(n % 100000000n).toString().padStart(8, "0")} RubikCoin` : `${n.toLocaleString("en-US")} base units`;
}
