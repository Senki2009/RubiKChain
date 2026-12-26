import { NextRequest, NextResponse } from "next/server";
import { localOperatorEnabled } from "@/lib/site-mode";
import { miningCommand, miningState } from "@/lib/mining-control";
import { allowsMiningAccess } from "@/lib/mining-access";
import { readWorkerObservation } from "@/lib/worker-observation";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function control(req: NextRequest, write: boolean) {
  if (!localOperatorEnabled()) return reply({ message: "This website is read-only. Mining control is unavailable." }, 403);
  const token = process.env.RUBIK_MINING_CONTROL_TOKEN;
  if (process.env.RUBIK_MINING_MODE === "demo" || !token) {
    return reply({ message: "Mining control is disabled. Use the local launcher to enable it." }, 403);
  }
  // This operator endpoint is exclusively for the loopback-bound local application.
  const origin = process.env.RUBIK_CONTROL_ORIGIN || "http://localhost:3000";
  if (!allowsMiningAccess(req, write, origin)) {
    return reply({ message: "Open the local mining panel to control this node." }, 403);
  }
  let body: string | undefined;
  if (write) {
    if (req.headers.get("content-type") !== "application/json") return reply({ message: "JSON required." }, 415);
    // Only a small, explicit desired state is accepted; never toggle or execute shell commands.
    const reader = req.body?.getReader();
    let raw = "";
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += new TextDecoder().decode(value);
        if (raw.length > 256) { await reader.cancel(); return reply({ message: "Request too large." }, 413); }
      }
    }
    try { body = JSON.stringify(miningCommand.parse(JSON.parse(raw))); }
    catch { return reply({ message: "Invalid mining settings." }, 400); }
  }
  try {
    const node = new URL(process.env.RUBIK_MINING_NODE_URL || process.env.RUBIK_NODE_URL || "http://127.0.0.1:42001");
    if (node.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(node.hostname) || node.username || node.password) throw Error();
    if (body && JSON.parse(body).enabled === true && process.env.RUBIK_WORKER_STATUS_FILE) {
      const worker = await readWorkerObservation(process.env.RUBIK_WORKER_STATUS_FILE, node.origin);
      if (!worker.backend || !["waiting", "computing", "submitting"].includes(worker.phase)) {
        return reply({ message: "The local worker is not ready. Check its status and restart the launcher if it failed." }, 409);
      }
    }
    const response = await fetch(new URL("/v1/mining", node), {
      method: write ? "POST" : "GET", cache: "no-store", redirect: "error",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body, signal: AbortSignal.any([req.signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) throw Error();
    return reply(miningState.parse(await response.json()));
  } catch {
    return reply({ message: "Unable to confirm mining state. Refresh before retrying." }, 503);
  }
}
export const GET = (req: NextRequest) => control(req, false);
export const POST = (req: NextRequest) => control(req, true);
