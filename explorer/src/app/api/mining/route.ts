import { NextRequest, NextResponse } from "next/server";
import { isHeight, parsePage, parseStatus, request } from "@/lib/node-api";
import { miningDemoRead } from "@/lib/mining-demo";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const resource = req.nextUrl.searchParams.get("resource");
  const before = req.nextUrl.searchParams.get("before");
  const mode = process.env.RUBIK_MINING_MODE === "demo" ? "demo" : "live";
  const reply = (body: unknown, status = 200) =>
    NextResponse.json(body, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  if (
    (resource !== "status" && resource !== "blocks") ||
    (before !== null &&
      (resource !== "blocks" || !isHeight(before) || before === "0"))
  ) {
    return reply(
      { message: "Invalid monitoring resource or pagination cursor." },
      400,
    );
  }
  const path =
    resource === "status"
      ? "/v1/status"
      : `/v1/blocks?limit=10${before ? `&before=${before}` : ""}`;
  const parse = (value: unknown) =>
    resource === "status" ? parseStatus(value) : parsePage(value);
  if (mode === "demo") {
    try {
      return reply({ mode, data: parse(miningDemoRead(path)) });
    } catch {
      return reply(
        { message: "Demo fixture does not match the monitoring contract." },
        502,
      );
    }
  }
  const result = await request(path, parse, { signal: req.signal });
  return result.ok
    ? reply({ mode, data: result.data })
    : reply(
        { message: result.message, kind: result.kind },
        result.kind === "invalid" ? 502 : 503,
      );
}
