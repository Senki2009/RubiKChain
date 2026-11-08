/** RubikCoin amounts are atomic integers: 1 coin = 100,000,000 atoms. */
export const COIN = 100_000_000n;
export const DEMO_FEE = 1_000n;

export function parseAmount(input: string): bigint {
  const value = input.trim().replace(",", ".");
  if (!/^(0|[1-9]\d*)(\.\d{1,8})?$/.test(value) || value.length > 100)
    throw new Error(
      "Введите неотрицательное число: до 8 знаков после запятой, без экспоненты.",
    );
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * COIN + BigInt(fraction.padEnd(8, "0"));
}

export function formatAmount(atoms: bigint): string {
  const sign = atoms < 0n ? "−" : "";
  const value = atoms < 0n ? -atoms : atoms;
  return `${sign}${value / COIN}.${(value % COIN).toString().padStart(8, "0")}`;
}

export function normalizeAddress(value: string): string {
  const address = value.trim();
  if (!/^[a-fA-F0-9]{64}$/.test(address))
    throw new Error(
      "Публичный адрес должен содержать ровно 64 шестнадцатеричных символа.",
    );
  return address.toLowerCase();
}

export type WalletTransfer = {
  id: string;
  direction: "in" | "out" | "self";
  counterparty: string;
  amount: bigint;
  fee: bigint;
  status: "pending" | "confirmed";
  timestamp: string | null;
  height?: string;
  confirmations?: string;
};
export type WalletSnapshot = {
  address: string;
  available: bigint;
  lockedRewards: bigint;
  transfers: WalletTransfer[];
  chainId?: string;
  genesis?: string;
  tip?: string;
  tipHeight?: string;
  nonce?: string;
  exists?: boolean;
  nextCursor?: string | null;
  pendingTruncated?: boolean;
};
export type DemoScenario = "ready" | "offline" | "error";
/** Read-only boundary: deliberately has no signing or submission methods. */
export interface WalletAdapter {
  read(
    address: string,
    scenario: DemoScenario,
    signal: AbortSignal,
  ): Promise<WalletSnapshot>;
}

export function reviewTransfer(
  sender: string,
  recipient: string,
  amount: string,
  fee: string,
  available: bigint,
) {
  const from = normalizeAddress(sender);
  const to = normalizeAddress(recipient);
  if (from === to)
    throw new Error("Адрес получателя совпадает с адресом просмотра.");
  const atoms = parseAmount(amount);
  const feeAtoms = parseAmount(fee);
  if (atoms <= 0n) throw new Error("Сумма перевода должна быть больше нуля.");
  const total = atoms + feeAtoms;
  if (total > available)
    throw new Error(
      "Недостаточно доступных средств с учётом комиссии. Заблокированные награды недоступны.",
    );
  return { from, to, amount: atoms, fee: feeAtoms, total };
}
