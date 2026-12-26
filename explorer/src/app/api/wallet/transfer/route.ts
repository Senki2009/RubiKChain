import { NextRequest, NextResponse } from "next/server";
import { localOperatorEnabled } from "@/lib/site-mode";
import { inspectSigned, prepareTransfer, submitTransfer } from "@/lib/wallet-submit";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("prepare"), transfer: z.unknown() }).strict(),
  z.object({ action: z.enum(["inspect", "submit"]), request: z.unknown(), signed: z.unknown() }).strict(),
]);
export async function POST(req: NextRequest) {
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (!localOperatorEnabled()) return reply({ message: "This website is read-only. Transfer submission is unavailable." }, 403);
  const origin = process.env.RUBIK_WALLET_ORIGIN;
  if (process.env.RUBIK_WALLET_MODE === "demo" || !origin) return reply({ message: "Отправка отключена в настройках сервера." }, 403);
  try {
    const expected = new URL(origin);
    if (expected.origin !== origin || req.headers.get("origin") !== origin || req.headers.get("host") !== expected.host || req.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ message: "Недопустимый источник запроса." }, 403);
    const reader = req.body?.getReader(); if (!reader) return reply({ message: "Нет данных." }, 400);
    let expired = false;
    const timer = setTimeout(() => { expired = true; void reader.cancel().catch(() => {}); }, 5000);
    let size = 0; const chunks: Uint8Array[] = [];
    try {
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        size += chunk.value.length; if (size > 8192) return reply({ message: "Файл слишком большой." }, 413);
        chunks.push(chunk.value);
      }
    } finally { clearTimeout(timer); await reader.cancel(); }
    if (expired) return reply({ message: "Время загрузки файла истекло." }, 408);
    const input = command.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (input.action === "prepare") return reply({ request: await prepareTransfer(input.transfer, { signal: req.signal }) });
    if (input.action === "inspect") return reply({ id: inspectSigned(input.request, input.signed).id });
    return reply(await submitTransfer(input.request, input.signed, { signal: req.signal }));
  } catch (error) {
    return reply({ message: error instanceof z.ZodError ? "Неверный формат перевода. Загружайте только подписанный JSON, не файл кошелька." : error instanceof Error ? error.message : "Не удалось обработать перевод." }, 400);
  }
}
