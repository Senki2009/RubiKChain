import { z } from "zod";
const counter = z.string().refine(v => /^(0|[1-9][0-9]{0,38})$/.test(v) && BigInt(v) <= (1n << 128n) - 1n);
export const miningTelemetry = z.object({
  attempts: counter, blocks_found: counter, uptime_ms: counter, enabled_ms: counter,
  average_hps: counter.nullable(),
})
  // Run cross-field arithmetic only after every decimal string passed validation.
  .transform(t => t).refine(t => BigInt(t.enabled_ms) <= BigInt(t.uptime_ms) && BigInt(t.blocks_found) <= BigInt(t.attempts)
  && (t.enabled_ms === "0" ? t.average_hps === null : t.average_hps !== null && BigInt(t.average_hps) === BigInt(t.attempts) * 1000n / BigInt(t.enabled_ms)));
export const miningSettings = z.object({
  tick_ms: z.number().int().min(10).max(60_000),
  hashes_per_tick: z.number().int().min(1).max(4096),
});
export const miningCommand = miningSettings.partial().extend({ enabled: z.boolean().optional() }).strict()
  .refine(value => Object.values(value).some(v => v !== undefined), "Provide a mining command.");
export const miningState = miningSettings.extend({
  enabled: z.boolean(), miner: z.string().regex(/^[0-9a-f]{64}$/), backend: z.enum(["cpu", "external"]),
  telemetry: miningTelemetry.optional(),
  external_blocks_accepted: counter.optional(),
});
export type MiningCommand = z.infer<typeof miningCommand>;
