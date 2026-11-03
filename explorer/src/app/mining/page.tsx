import type { Metadata } from "next";
import { publicAddress } from "@/lib/mining";
import { demoMiner } from "@/lib/mining-demo";
import { MiningDashboard } from "./dashboard";
import "./mining.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "RubikChain Mining — Node monitoring",
  description:
    "Observe canonical blocks and control mining on a configured local RubikChain node.",
};
export default function MiningPage() {
  const demo = process.env.RUBIK_MINING_MODE === "demo";
  const configured = publicAddress.safeParse(process.env.RUBIK_MINER_ADDRESS);
  return (
    <MiningDashboard
      demo={demo}
      initialAddress={
        configured.success ? configured.data : demo ? demoMiner : ""
      }
    />
  );
}
