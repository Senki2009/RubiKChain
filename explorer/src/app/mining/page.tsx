import type { Metadata } from "next";
import { localOperatorEnabled } from "@/lib/site-mode";
import { publicAddress } from "@/lib/mining";
import { demoMiner } from "@/lib/mining-demo";
import { MiningDashboard } from "./dashboard";
import "./mining.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "RubikChain Mining — Node monitoring",
  description:
    "Observe RubiKChain test-network blocks and mining activity.",
};
export default function MiningPage() {
  const demo = process.env.RUBIK_MINING_MODE === "demo";
  const operator = localOperatorEnabled();
  const configured = publicAddress.safeParse(process.env.RUBIK_MINER_ADDRESS);
  return (
    <MiningDashboard
      demo={demo}
      operator={operator}
      initialAddress={
        operator && configured.success ? configured.data : demo ? demoMiner : ""
      }
    />
  );
}
