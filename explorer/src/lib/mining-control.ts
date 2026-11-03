import { z } from "zod";
export const miningSettings = z.object({
  tick_ms: z.number().int().min(10).max(60_000),
  hashes_per_tick: z.number().int().min(1).max(4096),
});
export const miningCommand = miningSettings.partial().extend({ enabled: z.boolean().optional() }).strict()
  .refine(value => Object.values(value).some(v => v !== undefined), "Provide a mining command.");
export const miningState = miningSettings.extend({
  enabled: z.boolean(), miner: z.string().regex(/^[0-9a-f]{64}$/), backend: z.literal("cpu"),
});
export type MiningCommand = z.infer<typeof miningCommand>;
