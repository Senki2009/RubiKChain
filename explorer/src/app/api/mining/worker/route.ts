import { NextRequest, NextResponse } from "next/server";
import { localOperatorEnabled } from "@/lib/site-mode";
import { allowsMiningAccess } from "@/lib/mining-access";
import { readWorkerObservation } from "@/lib/worker-observation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  if (!localOperatorEnabled() || process.env.RUBIK_MINING_MODE === "demo" || !process.env.RUBIK_MINING_CONTROL_TOKEN
    || !allowsMiningAccess(req, false, process.env.RUBIK_CONTROL_ORIGIN || "http://localhost:3000")) {
    return NextResponse.json({ message: "Worker status is available only in the local mining panel." }, { status: 403, headers });
  }
  const state = await readWorkerObservation(process.env.RUBIK_WORKER_STATUS_FILE,
    process.env.RUBIK_MINING_NODE_URL || process.env.RUBIK_NODE_URL || "http://127.0.0.1:42001");
  return NextResponse.json(state, { headers });
}
