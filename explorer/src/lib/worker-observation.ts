import { open } from "node:fs/promises";
import { z } from "zod";
import { workerState, type WorkerState } from "./worker-state.ts";

const snapshot = workerState.extend({
  version: z.literal(1), node: z.string(), backend: z.enum(["cpu", "cuda"]),
  phase: z.enum(["starting", "waiting", "computing", "submitting", "failed", "stopped"]),
  updated_at: z.number().int().nonnegative().safe(),
}).refine(value => (value.phase === "failed") === (value.error !== null));
const unavailable: WorkerState = { backend: null, phase: "unavailable", error: null, updated_at: null };

export async function readWorkerObservation(file: string | undefined, node: string, now = Date.now()): Promise<WorkerState> {
  if (!file) return unavailable;
  try {
    // This path comes only from the local launcher, never from the request.
    const handle = await open(file, "r");
    let raw: string;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 4096) return unavailable;
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(4097), 0, 4097, 0);
      if (bytesRead > 4096) return unavailable;
      raw = buffer.subarray(0, bytesRead).toString("utf8");
    } finally { await handle.close(); }
    const value = snapshot.parse(JSON.parse(raw));
    if (new URL(value.node).origin !== new URL(node).origin || value.updated_at > now + 1000) return unavailable;
    const phase = !["failed", "stopped"].includes(value.phase) && now - value.updated_at > 5000 ? "stale" : value.phase;
    return { backend: value.backend, phase, updated_at: value.updated_at, error: value.error };
  } catch { return unavailable; }
}
