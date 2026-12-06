"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, Square, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { miningState, miningSettings, type MiningCommand } from "@/lib/mining-control";
import { workerState, workerLabels, workerErrors } from "@/lib/worker-state";


async function read(command?: MiningCommand) {
  const response = await fetch("/api/mining/control", {
    method: command === undefined ? "GET" : "POST", cache: "no-store",
    headers: command === undefined ? undefined : { "Content-Type": "application/json" },
    body: command === undefined ? undefined : JSON.stringify(command),
    signal: AbortSignal.timeout(7000),
  });
  const body = await response.json();
  if (!response.ok) throw Error(body.message || "Unable to confirm mining state.");
  return miningState.parse(body);
}
export function MiningControl({ demo }: { demo: boolean }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<{ tick_ms: string; hashes_per_tick: string } | null>(null);
  const [validation, setValidation] = useState("");
  const query = useQuery({ queryKey: ["mining-control"], queryFn: () => read(), enabled: !demo, retry: false, refetchInterval: 5000 });
  const worker = useQuery({ queryKey: ["mining-worker"], enabled: !demo, retry: false, refetchInterval: 2000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/mining/worker", { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      if (!response.ok) throw Error("Worker status unavailable");
      return workerState.parse(await response.json());
    },
  });
  const command = useMutation({ mutationFn: read, retry: false,
    onSuccess: (data) => { client.setQueryData(["mining-control"], data); setDraft(null); },
    onSettled: () => { void client.invalidateQueries({ queryKey: ["mining-control"] }); void client.invalidateQueries({ queryKey: ["mining-worker"] }); },
  });
  const uncertain = query.isError || command.isError;
  const label = demo ? "Unavailable in demo" : command.isPending ? "Applying command…" : uncertain ? "State unconfirmed" : query.data ? query.data.backend === "external" ? query.data.enabled ? "Worker jobs enabled" : "Worker jobs stopped" : query.data.enabled ? "Mining active" : "Mining stopped" : "Connecting…";
  const disabled = demo || !query.data || query.isError || command.isPending || command.isError;
  const phase = worker.isError ? "unavailable" : worker.data?.phase ?? "starting";
  useEffect(() => {
    if (phase === "failed") void client.invalidateQueries({ queryKey: ["mining-control"] });
  }, [phase, client]);
  const workerBlocked = query.data?.backend === "external" && Boolean(worker.data?.backend)
    && !["waiting", "computing", "submitting"].includes(phase);
  return <section className="m-mining-control" aria-labelledby="mining-control-title">
    <div>
      <h2 id="mining-control-title">Mining control</h2>
      <p>Control one local node. Stopping mining keeps the node online and syncing.</p>
      {query.data && <p className="m-control-address">Controlled miner <code>{query.data.miner}</code></p>}
      <p className="m-control-state" role="status">{label}</p>
      {!demo && (query.data?.backend === "external" || worker.data?.backend) && <div className="m-worker" aria-label="Local worker status">
        <p className="m-control-state" role="status">{worker.data?.backend === "cuda" ? "CUDA GPU" : worker.data?.backend === "cpu" ? "External CPU" : "External worker"} · {workerLabels[phase]}</p>
        {phase === "failed" ? <p role="alert">{worker.data?.error ? workerErrors[worker.data.error] : "The worker stopped unexpectedly."} Check the local worker log, then restart the launcher. There is no automatic restart.</p>
          : phase === "stale" || phase === "unavailable" ? <p>Worker activity cannot be confirmed. Check the local launcher and worker log.</p>
          : <p className="m-muted">{phase === "waiting" ? "Process connected; waiting for a valid node job." : "Process activity reported by the local worker; this is not a hashrate measurement."}</p>}
        {worker.data?.updated_at && <p className="m-muted">Last worker report: <time dateTime={new Date(worker.data.updated_at).toISOString()}>{new Date(worker.data.updated_at).toLocaleTimeString("en-GB")}</time>. Updates every 2 seconds.</p>}
      </div>}
      {(query.isError || command.isError) && <p role="alert">{(command.error || query.error)?.message}</p>}
      <p className="m-muted">{query.data?.backend === "external" ? "External worker mode. Start enables jobs; Stop cancels all jobs. The worker runs separately from this page." : "Uses this computer’s CPU. Changes last until the node restarts."} The address filter below does not change the controlled miner.</p>
      {query.data?.backend === "external" && !uncertain ? <p className="m-muted">Worker hashrate is not available in this panel. CPU workload settings do not apply in external mode.</p> : query.data?.telemetry && !uncertain ? <>
        <dl className="m-telemetry" aria-label="CPU mining measurements">
          <div><dt>Average while enabled</dt><dd>{query.data.telemetry.average_hps === null ? "Waiting for measurement" : `${BigInt(query.data.telemetry.average_hps).toLocaleString("en-US")} H/s`}</dd></div>
          <div><dt>Hash attempts</dt><dd>{BigInt(query.data.telemetry.attempts).toLocaleString("en-US")}</dd></div>
          <div><dt>Locally found blocks</dt><dd>{BigInt(query.data.telemetry.blocks_found).toLocaleString("en-US")}</dd></div>
          <div><dt>Mining enabled</dt><dd>{(BigInt(query.data.telemetry.enabled_ms) / 1000n).toLocaleString("en-US")} s</dd></div>
          <div><dt>Node uptime</dt><dd>{(BigInt(query.data.telemetry.uptime_ms) / 1000n).toLocaleString("en-US")} s</dd></div>
        </dl>
        <p className="m-muted">Since this node started; resets on restart. Average includes scheduling and timestamp waits while enabled, excludes pauses, and stays frozen while stopped. Found blocks may leave the canonical chain; this is not a reward total. Updated every 5 seconds.</p>
      </> : <p className="m-muted">{uncertain ? "Measurements unconfirmed. Check the node connection." : "Mining measurements are not available from this node."}</p>}
    </div>
    <div className="m-control-actions"><div className="m-controls">
      <button disabled={disabled || workerBlocked || query.data?.enabled} onClick={() => command.mutate({ enabled: true })}><Play size={16} aria-hidden="true" />Start mining</button>
      <button disabled={disabled || !query.data?.enabled} onClick={() => command.mutate({ enabled: false })}><Square size={16} aria-hidden="true" />Stop mining</button>
      {uncertain && <button disabled={query.isFetching} onClick={async () => { command.reset(); await query.refetch(); }}><RefreshCw size={16} aria-hidden="true" />Check state</button>}
    </div>
    {query.data && query.data.backend === "cpu" && <form className="m-settings" onSubmit={event => {
      event.preventDefault();
      const parsed = miningSettings.safeParse({ tick_ms: Number(draft?.tick_ms ?? query.data.tick_ms), hashes_per_tick: Number(draft?.hashes_per_tick ?? query.data.hashes_per_tick) });
      if (!parsed.success) { setValidation("Use whole numbers: 10–60,000 ms and 1–4,096 hashes."); return; }
      setValidation(""); command.mutate(parsed.data);
    }}>
      <fieldset disabled={disabled}>
        <legend>CPU workload</legend>
        <label>Workload preset<select value="" onChange={event => {
          const presets = { light: { tick_ms: "1000", hashes_per_tick: "256" }, balanced: { tick_ms: "250", hashes_per_tick: "1024" }, high: { tick_ms: "50", hashes_per_tick: "4096" } };
          setDraft(presets[event.target.value as keyof typeof presets]);
        }}><option value="" disabled>Choose a preset</option><option value="light">Light</option><option value="balanced">Balanced</option><option value="high">High</option></select></label>
        <label>Interval (ms)<input type="number" min={10} max={60000} step={1} required value={draft?.tick_ms ?? query.data.tick_ms} onChange={event => setDraft({ tick_ms: event.target.value, hashes_per_tick: draft?.hashes_per_tick ?? String(query.data.hashes_per_tick) })} /></label>
        <label>Hashes per interval<input type="number" min={1} max={4096} step={1} required value={draft?.hashes_per_tick ?? query.data.hashes_per_tick} onChange={event => setDraft({ hashes_per_tick: event.target.value, tick_ms: draft?.tick_ms ?? String(query.data.tick_ms) })} /></label>
        <button type="submit" disabled={!draft}>{command.isPending ? "Applying…" : "Apply settings"}</button>
      </fieldset>
      <p className="m-muted">Current: {query.data.hashes_per_tick} hashes / {query.data.tick_ms} ms. This is a work budget, not a measured hashrate or CPU percentage.</p>
      {validation && <p role="alert">{validation}</p>}
    </form>}
    </div>
  </section>;
}
