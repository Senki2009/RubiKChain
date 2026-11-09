import { readNetwork } from "@/lib/network";
import { NextRequest, NextResponse } from "next/server";
import {
  request,
  parseStatus,
  parsePage,
  parseBlock,
  parseAccount,
  parseTransaction,
  isHash,
  isHeight,
  isHistoryCursor,
  parseHistory,
  parseFeed,
  parsePool,
} from "@/lib/node-api";
import { demoRead } from "@/lib/demo";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const resource = params.get("resource");
  if (resource === "network") {
    const demo = process.env.RUBIK_EXPLORER_MODE === "demo";
    const result = await readNetwork({ signal: req.signal, ...(demo ? { fetcher: async (url) => Response.json(demoRead(new URL(String(url)).pathname)) } : {}) });
    return NextResponse.json({ ...result, mode: demo ? "demo" : "live" }, { headers: { "Cache-Control": "no-store" } });
  }

  const id = params.get("id") ?? "";
  const before = params.get("before");
  let path: string;
  let parse: (value: unknown) => unknown;
  if (resource === "mempool" && !id && !before) {
    path = "/v1/mempool?limit=20";
    parse = parsePool;
  } else if (resource === "transactions" && !id && (!before || isHistoryCursor(before))) {
    path = `/v1/transactions?limit=10${before ? `&cursor=${encodeURIComponent(before)}` : ""}`;
    parse = parseFeed;
  } else if (resource === "history" && isHash(id) && (!before || isHistoryCursor(before))) {
    path = `/v1/accounts/${id.toLowerCase()}/transactions?limit=10${before ? `&cursor=${encodeURIComponent(before)}` : ""}`;
    parse = parseHistory;
  } else if (resource === "status") {
    path = "/v1/status";
    parse = parseStatus;
  } else if (
    resource === "blocks" &&
    (!before || (isHeight(before) && before !== "0"))
  ) {
    path = `/v1/blocks?limit=10${before ? `&before=${before}` : ""}`;
    parse = parsePage;
  } else if (resource === "block" && (isHash(id) || isHeight(id))) {
    path = `/v1/blocks/${id.toLowerCase()}`;
    parse = parseBlock;
  } else if (resource === "address" && isHash(id)) {
    path = `/v1/accounts/${id.toLowerCase()}`;
    parse = parseAccount;
  } else if (resource === "tx" && isHash(id)) {
    path = `/v1/transactions/${id.toLowerCase()}`;
    parse = parseTransaction;
  } else
    return NextResponse.json(
      {
        ok: false,
        kind: "invalid",
        message: "Invalid resource identifier or page cursor.",
      },
      { status: 400 },
    );
  const mode = process.env.RUBIK_EXPLORER_MODE === "demo" ? "demo" : "live";
  let result;
  if (mode === "demo") {
    const value = demoRead(path);
    try {
      result = value
        ? { ok: true, data: parse(value) }
        : {
            ok: false,
            kind: "missing",
            message: "Record not found in the synthetic demo dataset.",
          };
    } catch {
      result = {
        ok: false,
        kind: "invalid",
        message: "Demo fixture does not match the API contract.",
      };
    }
  } else result = await request(path, parse, { signal: req.signal });
  return NextResponse.json(
    { ...result, mode },
    { headers: { "Cache-Control": "no-store" } },
  );
}
