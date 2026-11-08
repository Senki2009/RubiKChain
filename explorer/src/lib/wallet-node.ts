import { z } from "zod";
import { isHash, isHistoryCursor, parseAccount, parseHistory, parsePool, parseStatus, request } from "./node-api.ts";

const atomic = z.string().regex(/^(0|[1-9][0-9]{0,19})$/).refine(v => BigInt(v) <= 18446744073709551615n);
const hash = z.string().refine(isHash).transform(v => v.toLowerCase());
export const monetarySchema = z.object({
  policy: z.literal("rubik_coin_v1"), asset: z.literal("RubikCoin"), decimals: z.literal(8),
  maturity: z.literal("100"), tip: hash, tip_height: atomic,
});
export function parseWalletAccount(value: unknown) {
  return { ...parseAccount(value), locked_rewards: z.object({ locked_rewards: atomic }).parse(value).locked_rewards };
}
export function parseWalletData(value: unknown) {
  const raw = z.object({ status: z.unknown(), monetary: z.unknown(), account: z.unknown(), history: z.unknown(), pool: z.unknown() }).parse(value);
  const status = parseStatus(raw.status), monetary = monetarySchema.parse(raw.monetary);
  const account = parseWalletAccount(raw.account), history = parseHistory(raw.history), pool = parsePool(raw.pool);
  if ([monetary, account, history, pool].some(s => s.tip !== status.tip || s.tip_height !== status.height)) throw new Error("Вершина цепочки изменилась во время чтения. Обновите данные.");
  if (history.address !== account.address || [...history.items.map(t => t.transaction), ...pool.items].some(t => t.chain_id !== status.chain_id)) throw new Error("Ответы узла относятся к разным адресам или сетям.");
  return { status, monetary, account, history, pool };
}
export type WalletData = ReturnType<typeof parseWalletData>;
type Options = Parameters<typeof request>[2];
/** Fixed read-only paths. Destination comes only from trusted server configuration. */
export async function readWallet(address: string, cursor: string | null, options: Options = {}): Promise<WalletData> {
  if (!isHash(address) || (cursor !== null && !isHistoryCursor(cursor))) throw new Error("Некорректный адрес или страница истории.");
  address = address.toLowerCase();
  for (let attempt = 0; attempt < 2; attempt++) {
    const results = await Promise.all([
      request("/v1/status", parseStatus, options),
      request("/v1/monetary", v => {
        if (typeof v === "object" && v !== null && "policy" in v && v.policy === "legacy_fees_only") return null;
        return monetarySchema.parse(v);
      }, options),
      request(`/v1/accounts/${address}`, parseWalletAccount, options),
      request(`/v1/accounts/${address}/transactions?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, parseHistory, options),
      request("/v1/mempool?limit=20", parsePool, options),
    ]);
    const [s, m, a, h, p] = results;
    if (!s.ok || !m.ok || !a.ok || !h.ok || !p.ok) {
      const failed = results.find(r => !r.ok);
      if (failed && !failed.ok && failed.kind === "reorg") throw new Error("История изменилась после реорганизации. Нажмите «Обновить данные», чтобы начать с первой страницы.");
      throw new Error("Не удалось прочитать узел или проверить его ответ. Проверьте подключение и повторите загрузку.");
    }
    if (!m.data) throw new Error("Узел использует legacy_fees_only, а не RubikCoin. Подключите сеть с политикой rubik_coin_v1.");
    if (a.data.address !== address || h.data.address !== address) throw new Error("Узел вернул данные другого адреса.");
    if ([m.data, a.data, h.data, p.data].some(v => v.tip !== s.data.tip || v.tip_height !== s.data.height)) continue;
    return parseWalletData({ status: s.data, monetary: m.data, account: a.data, history: h.data, pool: p.data });
  }
  throw new Error("Вершина цепочки изменилась во время чтения. Обновите данные.");
}
