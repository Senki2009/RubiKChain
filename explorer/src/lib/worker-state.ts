import { z } from "zod";

export const workerState = z.object({
  backend: z.enum(["cpu", "cuda"]).nullable(),
  phase: z.enum(["starting", "waiting", "computing", "submitting", "failed", "stopped", "stale", "unavailable"]),
  updated_at: z.number().int().nonnegative().safe().nullable(),
  error: z.enum(["computation", "connection", "submission_unconfirmed", "unexpected_exit", "pause_failed"]).nullable(),
}).strict();
export type WorkerState = z.infer<typeof workerState>;

export const workerLabels: Record<WorkerState["phase"], string> = {
  starting: "Starting worker", waiting: "Waiting for work", computing: "Computing hashes",
  submitting: "Submitting solution", failed: "Worker failed", stopped: "Worker stopped",
  stale: "Worker status is stale", unavailable: "Worker status unavailable",
};
export const workerErrors: Record<NonNullable<WorkerState["error"]>, string> = {
  computation: "The CUDA computation or hash verification failed.",
  connection: "The worker could not confirm communication with the node.",
  submission_unconfirmed: "A solution was sent, but acceptance is unconfirmed. Check the node before restarting.",
  unexpected_exit: "The worker process exited unexpectedly.",
  pause_failed: "The worker failed and mining could not be paused. The launcher stopped the node.",
};
