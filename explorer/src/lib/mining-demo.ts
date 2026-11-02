// Explicit development adapter, never a fallback for an unavailable node.
// Share RubikScan's deterministic dataset so linked records remain inspectable.
import { demoRead } from "./demo";
import { parsePage } from "./node-api";
export const demoMiner = parsePage(demoRead("/v1/blocks?limit=10")).items[0]
  .miner;
export function miningDemoRead(path: string): unknown {
  return demoRead(path);
}
