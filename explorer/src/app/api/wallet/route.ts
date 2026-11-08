import { NextRequest, NextResponse } from "next/server";
import { isHash, isHistoryCursor } from "@/lib/node-api";
import { readWallet } from "@/lib/wallet-node";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address") ?? "";
  const cursor = req.nextUrl.searchParams.get("cursor");
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (!isHash(address) || (cursor !== null && !isHistoryCursor(cursor))) return reply({ message: "Некорректный адрес или страница истории." }, 400);
  if (process.env.RUBIK_WALLET_MODE === "demo") return reply({ message: "Сервер кошелька настроен на демонстрационный режим." }, 409);
  try {
    return reply(await readWallet(address, cursor, { signal: req.signal }));
  } catch (error) {
    return reply({ message: error instanceof Error ? error.message : "Узел недоступен. Повторите загрузку." }, 503);
  }
}
