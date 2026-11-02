import { z } from "zod";
import { parseStatus, parsePage } from "./node-api";
import type { BlockSummary } from "./node-api";

export const POLL_MS = 12_000;
export const publicAddress = z
  .string()
  .regex(
    /^[0-9a-fA-F]{64}$/,
    "Enter a public address of exactly 64 hexadecimal characters.",
  )
  .transform((v) => v.toLowerCase());
const mode = z.enum(["live", "demo"]);
export const statusResponse = z.object({
  mode,
  data: z.unknown().transform(parseStatus),
});
export const blocksResponse = z.object({
  mode,
  data: z.unknown().transform(parsePage),
});
export type MiningStatus = z.output<typeof statusResponse>;
export type MiningBlocks = z.output<typeof blocksResponse>;

export async function readMining<T>(
  resource: "status" | "blocks",
  schema: { parse: (value: unknown) => T },
  signal: AbortSignal,
  before = "",
): Promise<T> {
  const params = new URLSearchParams({
    resource,
    ...(before ? { before } : {}),
  });
  const response = await fetch(`/api/mining?${params}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = z.object({ message: z.string() }).safeParse(body);
    throw new Error(
      error.success
        ? error.data.message
        : "Monitoring service unavailable. Refresh to retry.",
    );
  }
  try {
    return schema.parse(await response.json());
  } catch {
    throw new Error(
      "Invalid node response. The last successful observation is retained; refresh to retry.",
    );
  }
}

export function selectBlocks(
  items: BlockSummary[],
  address: string,
  found: boolean,
  sort: "height" | "transaction_count",
  ascending: boolean,
) {
  return items
    .filter((b) => !found || b.miner === address)
    .sort((a, b) => {
      const left = BigInt(a[sort]),
        right = BigInt(b[sort]);
      return (left < right ? -1 : left > right ? 1 : 0) * (ascending ? 1 : -1);
    });
}
