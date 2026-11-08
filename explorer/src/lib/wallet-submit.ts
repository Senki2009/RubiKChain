import { createHash, createPublicKey, verify } from "node:crypto";
import { readWallet } from "./wallet-node.ts";
import { parseTransaction, request as nodeRequest } from "./node-api.ts";
import { matchSigned, signedTransferSchema, transferRequestSchema, prepareSchema, type TransferRequest } from "./wallet-transfer.ts";

export function inspectSigned(rawRequest: unknown, rawSigned: unknown) {
  const request = transferRequestSchema.parse(rawRequest), signed = signedTransferSchema.parse(rawSigned);
  matchSigned(request, signed);
  const le = (value: string) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return b; };
  const bytes = Buffer.concat([Buffer.from("rubik/tx/v1"), le(signed.chain_id), Buffer.from(signed.sender, "hex"), Buffer.from(signed.recipient, "hex"), le(signed.amount), le(signed.fee), le(signed.nonce)]);
  const signature = Buffer.from(signed.signature, "hex");
  const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(signed.sender, "hex")]), format: "der", type: "spki" });
  if (!verify(null, bytes, key, signature)) throw new Error("Подпись Ed25519 недействительна.");
  const id = createHash("sha256").update("rubik/txid/v1").update(bytes).update(signature).digest("hex");
  return { request, signed, id };
}
type Options = Parameters<typeof nodeRequest>[2];
export async function prepareTransfer(value: unknown, options: Options = {}): Promise<TransferRequest> {
  const input = prepareSchema.parse(value), data = await readWallet(input.sender, null, options);
  // A bounded mempool cannot prove that every reservation was observed. Fail closed.
  if (data.pool.truncated || data.pool.items.some(tx => tx.sender === input.sender)) throw new Error("Есть ожидающие переводы или список mempool неполный. Дождитесь подтверждения и обновите данные.");
  if (BigInt(input.amount) + BigInt(input.fee) > BigInt(data.account.balance)) throw new Error("Недостаточно подтверждённых средств с учётом комиссии.");
  return transferRequestSchema.parse({ ...input, format: "rubik-transfer-request-v1", genesis: data.status.genesis, chain_id: data.status.chain_id, nonce: data.account.nonce });
}
export async function submitTransfer(rawRequest: unknown, rawSigned: unknown, options: Options = {}) {
  const { request, signed, id } = inspectSigned(rawRequest, rawSigned);
  const current = await readWallet(signed.sender, null, options);
  if (current.status.genesis !== request.genesis || current.status.chain_id !== request.chain_id) throw new Error("Подключённая сеть изменилась. Перевод не отправлен.");
  const existing = await nodeRequest(`/v1/transactions/${id}`, parseTransaction, options);
  if (existing.ok) {
    const observed = inspectSigned(request, signedTransferSchema.parse(Object.fromEntries(Object.entries(existing.data.transaction).filter(([k]) => k !== "id"))));
    if (observed.id !== id || existing.data.transaction.id !== id) throw new Error("Узел вернул другую транзакцию.");
    return { id, status: existing.data.status };
  }
  if (existing.kind !== "missing") throw new Error("Не удалось проверить наличие транзакции. Отправка не выполнена.");
  if (current.account.nonce !== signed.nonce) throw new Error("Nonce изменился. Подготовьте новый перевод.");
  if (current.pool.truncated || current.pool.items.some(tx => tx.sender === signed.sender)) throw new Error("Есть ожидающие переводы или список mempool неполный. Отправка не выполнена.");
  if (BigInt(signed.amount) + BigInt(signed.fee) > BigInt(current.account.balance)) throw new Error("Недостаточно подтверждённых средств.");
  const base = new URL(options?.base ?? process.env.RUBIK_NODE_URL ?? "http://127.0.0.1:42001");
  // readWallet has already validated this configured origin. Never accept it from input.
  try {
    const response = await (options?.fetcher ?? fetch)(new URL("/v1/transactions", base), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signed),
      redirect: "error", cache: "no-store", signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error();
    let text = "", size = 0;
    try {
      const decoder = new TextDecoder();
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        size += chunk.value.length; if (size > 4096) throw new Error();
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally { await reader.cancel(); }
    const receipt = JSON.parse(text);
    if (response.status !== 202 || receipt.id !== id || receipt.status !== "pending") throw new Error();
    return { id, status: "pending" as const };
  } catch {
    return { id, status: "unknown" as const };
  }
}
