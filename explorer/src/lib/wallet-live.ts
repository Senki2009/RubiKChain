import { normalizeAddress, type WalletSnapshot, type WalletTransfer } from "./wallet.ts";
import { parseWalletData, type WalletData } from "./wallet-node.ts";

export function toWalletSnapshot(data: WalletData): WalletSnapshot {
  const address = data.account.address;
  const convert = (tx: WalletData["pool"]["items"][number], status: "pending" | "confirmed"): WalletTransfer => ({
    id: tx.id, direction: tx.sender === address ? tx.recipient === address ? "self" : "out" : "in",
    counterparty: tx.sender === address ? tx.recipient : tx.sender,
    amount: BigInt(tx.amount), fee: BigInt(tx.fee), status, timestamp: null,
  });
  const confirmedIds = new Set(data.history.items.map(t => t.transaction.id));
  return {
    address, available: BigInt(data.account.balance), lockedRewards: BigInt(data.account.locked_rewards),
    chainId: data.status.chain_id, genesis: data.status.genesis, tip: data.status.tip, tipHeight: data.status.height,
    nonce: data.account.nonce, exists: data.account.exists, nextCursor: data.history.next_cursor,
    pendingTruncated: data.pool.truncated,
    transfers: [
      ...data.pool.items.filter(t => (t.sender === address || t.recipient === address) && !confirmedIds.has(t.id)).map(t => convert(t, "pending")),
      ...data.history.items.map(t => ({ ...convert(t.transaction, "confirmed"), height: t.height, confirmations: t.confirmations })),
    ],
  };
}
export async function readLiveWallet(input: string, signal: AbortSignal, cursor: string | null = null, fetcher: typeof fetch = fetch): Promise<WalletSnapshot> {
  const address = normalizeAddress(input);
  const response = await fetcher(`/api/wallet?address=${address}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), cache: "no-store", redirect: "error",
  });
  const value = await response.json();
  if (!response.ok) throw new Error(typeof value.message === "string" ? value.message : "Узел недоступен. Повторите загрузку.");
  const data = parseWalletData(value);
  if (data.account.address !== address) throw new Error("Узел вернул данные другого адреса.");
  return toWalletSnapshot(data);
}
