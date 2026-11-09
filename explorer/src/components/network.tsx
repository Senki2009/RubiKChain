"use client";
import { useQuery } from "@tanstack/react-query";
import { assetAmount, parseNetwork } from "@/lib/network";
import "./network.css";

function useNetwork(scope: "explorer" | "mining", interval: number | false = false) {
  return useQuery({ queryKey: ["node", "network", scope], queryFn: async ({ signal }) => {
    const response = await fetch(`/api/${scope}?resource=network`, { signal, cache: "no-store" });
    const value = await response.json();
    if (!response.ok || !value.ok) throw new Error("Network metadata unavailable. Amounts remain in base units.");
    return parseNetwork(value.data);
  }, refetchInterval: interval, retry: false });
}
export function Amount({ value, chainId, tip }: { value: string; chainId?: string; tip?: string }) {
  const query = useNetwork("explorer");
  return <span title={`${value} base units`}>{assetAmount(value, query.isError ? undefined : query.data, { chainId, tip })}</span>;
}
export function NetworkPanel({ scope = "explorer", interval = false }: { scope?: "explorer" | "mining"; interval?: number | false }) {
  const query = useNetwork(scope, interval);
  const network = query.isError ? undefined : query.data;
  if (!network) return <section className="network-data"><h2>Network policy</h2><p>{query.isError ? "Metadata unavailable. Amounts remain in base units." : "Reading monetary and consensus policy…"}</p><button onClick={() => void query.refetch()} disabled={query.isFetching}>Refresh policy</button></section>;
  const { status, monetary: money } = network;
  const amount = (value: string) => assetAmount(value, network, { chainId: status.chain_id });
  const rows: [string, string][] = [
    ["Asset", money.policy === "rubik_coin_v1" ? "RubikCoin · test network · 8 decimals" : "Legacy base units · fees only"],
    ["Difficulty policy", status.difficulty_policy === "epoch_60_v1" ? "Retarget every 60 blocks · target spacing 60 seconds" : status.difficulty_policy === "fixed" ? "Fixed SHA-256 PoW" : "Policy not reported by this node"],
    ["Next-block work", status.next_work ?? "Not reported"],
    ["Next-block target", status.next_target ?? "Not reported"],
    ["Observed height", status.height],
  ];
  if (money.policy === "rubik_coin_v1") rows.push(
    ["Issued supply", amount(money.minted)], ["Supply cap", amount(money.max_supply)],
    ["Locked rewards · network", amount(money.locked)], ["Next-block subsidy", amount(money.next_subsidy)],
    ["Reward maturity", `${money.maturity} blocks after mining · subsidy and fees`],
  );
  else rows.push(["Block subsidy", "None · transaction fees only"]);
  return <section className="network-data"><h2>Network policy</h2><dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p>One node observation at chain {status.chain_id}. Subsidy excludes fees; it is not a payout estimate for your miner. Target spacing is not a guaranteed block time.</p></section>;
}
