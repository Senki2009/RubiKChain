import type { WalletAdapter, WalletSnapshot } from "./wallet.ts";
import { normalizeAddress } from "./wallet.ts";

export const DEMO_ADDRESS = "a17c8e24d6b9503f".repeat(4);
export const DEMO_RECIPIENT = "b29d7f35e8c0614a".repeat(4);

/** Synthetic fixtures only. Never used as fallback for a live-node failure. */
export const walletDemoAdapter: WalletAdapter = {
  async read(input, scenario, signal) {
    const address = normalizeAddress(input);
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const abort = () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, 650);
      signal.addEventListener("abort", abort, { once: true });
    });
    if (scenario === "offline")
      throw new Error(
        "Узел недоступен — демонстрация потери связи. Проверьте подключение и повторите загрузку.",
      );
    if (scenario === "error")
      throw new Error(
        "Не удалось прочитать данные — демонстрация ошибки ответа. Повторите загрузку.",
      );
    const snapshot: WalletSnapshot = {
      address,
      available: 0n,
      lockedRewards: 0n,
      transfers: [],
    };
    if (address !== DEMO_ADDRESS) return snapshot;
    return {
      ...snapshot,
      // Available is already net of pending outgoing reservations and fees.
      available: 124875012345n,
      lockedRewards: 30000000000n,
      transfers: [
        {
          id: "1".repeat(64),
          direction: "out",
          counterparty: DEMO_RECIPIENT,
          amount: 1250000000n,
          fee: 1000n,
          status: "pending",
          timestamp: "2026-11-08T08:42:00Z",
        },
        {
          id: "2".repeat(64),
          direction: "in",
          counterparty: DEMO_RECIPIENT,
          amount: 25000000000n,
          fee: 0n,
          status: "confirmed",
          timestamp: "2026-11-07T14:20:00Z",
        },
        {
          id: "3".repeat(64),
          direction: "out",
          counterparty: "c".repeat(64),
          amount: 320000001n,
          fee: 1000n,
          status: "confirmed",
          timestamp: "2026-11-06T09:15:00Z",
        },
      ],
    };
  },
};
