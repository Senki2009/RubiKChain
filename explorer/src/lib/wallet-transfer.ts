import { z } from "zod";
const u64 = z.string().regex(/^(0|[1-9][0-9]{0,19})$/).refine(v => BigInt(v) <= 18446744073709551615n);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const fields = { chain_id: u64, sender: hash, recipient: hash, amount: u64, fee: u64, nonce: u64 };
const validAmount = (v: { amount: string; fee: string }) => BigInt(v.amount) > 0n && BigInt(v.fee) > 0n && BigInt(v.amount) + BigInt(v.fee) <= 18446744073709551615n;
export const transferRequestSchema = z.object({ format: z.literal("rubik-transfer-request-v1"), genesis: hash, ...fields }).strict().refine(validAmount);
export const signedTransferSchema = z.object({ ...fields, signature: z.string().regex(/^[a-f0-9]{128}$/) }).strict().refine(validAmount);
export const prepareSchema = z.object({ sender: hash, recipient: hash, amount: u64, fee: u64 }).strict().refine(validAmount);
export type TransferRequest = z.infer<typeof transferRequestSchema>;
export type SignedTransfer = z.infer<typeof signedTransferSchema>;
export function matchSigned(request: TransferRequest, signed: SignedTransfer) {
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    if (request[key] !== signed[key]) throw new Error("Подписанный файл не соответствует подготовленному переводу.");
  }
}
