"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useQuery, useQueries, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, RefreshCw, Radio, Pause } from "lucide-react";
import type {
  Account,
  Block,
  BlockPage,
  Status,
  Transaction,
  Result,
  AddressHistory,
  PoolSnapshot,
} from "@/lib/node-api";
import { formatUnits, parseSearch } from "@/lib/format";
import { Fields, HashValue, Notice, Loading } from "./ui";
import { BlockTable, TransferTable } from "./tables";

import { Amount, NetworkPanel } from "@/components/network";

const Activity = dynamic(() => import("./activity"), {
  ssr: false,
  loading: () => <p>Loading block chart…</p>,
});
type Envelope<T> = Result<T> & { mode: "demo" | "live" };
type Kind = "overview" | "block" | "tx" | "address";
async function read<T>(
  resource: string,
  id: string,
  signal: AbortSignal,
  before = "",
): Promise<Envelope<T>> {
  const params = new URLSearchParams({
    resource,
    ...(id ? { id } : {}),
    ...(before ? { before } : {}),
  });
  const response = await fetch(`/api/explorer?${params}`, {
    signal,
    cache: "no-store",
  });
  if (!response.ok && response.status !== 400)
    throw new Error("Explorer service unavailable. Retry the node read.");
  return response.json();
}
function useRead<T>(
  resource: string,
  id = "",
  interval: number | false = false,
  before = "",
  enabled = true,
) {
  return useQuery({
    queryKey: ["node", resource, id, before],
    queryFn: ({ signal }) => read<T>(resource, id, signal, before),
    enabled,
    refetchInterval: interval,
  });
}
function ReadState({
  result,
  error,
}: {
  result?: Envelope<unknown>;
  error?: Error | null;
}) {
  if (error)
    return <Notice title="Explorer unavailable">{error.message}</Notice>;
  if (!result) return <Loading />;
  if (!result.ok)
    return (
      <Notice
        title={
          result.kind === "missing"
            ? "Record not found"
            : result.kind === "offline"
              ? "Node offline"
              : "Data unavailable"
        }
      >
        {result.message} {result.kind === "reorg" ? "Use Latest history to restart." : "Use Refresh to retry."}
      </Notice>
    );
  return null;
}
export function ExplorerView({ kind, id = "" }: { kind: Kind; id?: string }) {
  const [auto, setAuto] = useState(true);
  const [before, setBefore] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const [txPage, setTxPage] = useState(0);
  const [notice, setNotice] = useState("");
  const client = useQueryClient();
  const interval = auto ? 12000 : false;
  const status = useRead<Status>("status", "", interval);
  const blocks = useRead<BlockPage>(
    "blocks",
    "",
    before ? false : interval,
    before,
    kind === "overview",
  );
  const detail = useRead<Block | Transaction | Account>(
    kind,
    id,
    interval,
    "",
    kind !== "overview",
  );
  const statusData = status.data?.ok ? status.data.data : undefined;
  const page = blocks.data?.ok ? blocks.data.data : undefined;
  const record = detail.data?.ok ? detail.data.data : undefined;
  const lastTip = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (statusData && lastTip.current && statusData.tip !== lastTip.current)
      setNotice(
        "Chain tip changed. New blocks or a reorganization may have changed earlier observations.",
      );
    if (statusData) lastTip.current = statusData.tip;
  }, [statusData]);
  const recentHeaders =
    page?.items.filter((b) => b.transaction_count !== "0").slice(0, 4) ?? [];
  const recent = useQueries({
    queries: recentHeaders.map((block) => ({
      queryKey: ["node", "block", block.id, ""],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        read<Block>("block", block.id, signal),
      refetchInterval: interval,
      staleTime: 8000,
    })),
  });
  const sampledBlocks = recent.flatMap((query) =>
    query.data?.ok &&
    query.data.data.canonical &&
    query.data.data.tip === page?.tip
      ? [query.data.data]
      : [],
  );
  const transfers = [
    ...new Map(
      sampledBlocks
        .flatMap((block) => block.transactions)
        .map((tx) => [tx.id, tx]),
    ).values(),
  ];
  const mode = status.data?.mode ?? blocks.data?.mode ?? detail.data?.mode;
  const connected = status.data?.ok === true && !status.isError;
  const refreshing =
    status.isFetching || blocks.isFetching || detail.isFetching;
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["node"] });
  };
  return (
    <>
      {mode === "demo" && (
        <div className="scan-demo" role="status">
          <strong>Demonstration mode</strong>
          <span>
            Synthetic fixtures. No live node is connected. Values are not
            network statistics.
          </span>
        </div>
      )}
      <div className="scan-title-row">
        <div>
          {kind !== "overview" && (
            <Link href="/explorer" className="scan-back">
              <ArrowLeft size={14} aria-hidden="true" /> Explorer
            </Link>
          )}
          <h1>
            {kind === "overview" ? (
              <>
                The chain,
                <br />
                <span>in plain sight.</span>
              </>
            ) : kind === "block" ? (
              "Block inspection"
            ) : kind === "tx" ? (
              "Transaction inspection"
            ) : (
              "Address inspection"
            )}
          </h1>
          <p className="scan-lead">
            {kind === "overview"
              ? "Every block. Every transfer. One verifiable record."
              : "Exact values from one node’s current observation."}
          </p>
        </div>
        <div className="scan-connection">
          <div className="scan-status">
            <Radio size={15} aria-hidden="true" />
            <strong>
              {mode === "demo"
                ? "Demo adapter"
                : connected
                  ? "Node reachable"
                  : status.isPending
                    ? "Connecting"
                    : "Node unavailable"}
            </strong>
          </div>
          <p>
            {auto ? "Polling every 12 seconds" : "Automatic refresh paused"}
          </p>
          <p>
            {status.dataUpdatedAt
              ? `Last read ${new Date(status.dataUpdatedAt).toLocaleTimeString("en-GB", { hour12: false })}`
              : "Awaiting first response"}
          </p>
          <div className="scan-controls">
            <button onClick={() => setAuto(!auto)} aria-pressed={!auto}>
              {auto ? (
                <Pause size={13} aria-hidden="true" />
              ) : (
                <Radio size={13} aria-hidden="true" />
              )}
              {auto ? "Pause" : "Resume"}
            </button>
            <button onClick={refresh} disabled={refreshing}>
              <RefreshCw size={13} aria-hidden="true" />
              {refreshing ? "Reading" : "Refresh"}
            </button>
          </div>
        </div>
      </div>
      <NetworkPanel interval={interval} />
      {notice && (
        <div className="scan-update" role="status">
          {notice}
          <button
            onClick={() => setNotice("")}
            aria-label="Dismiss chain update"
          >
            Dismiss
          </button>
        </div>
      )}
      {kind === "overview" ? (
        <>
          <div className="scan-network-line">
            <strong>Network observation</strong>
            <span>
              {statusData
                ? `Chain ${statusData.chain_id}`
                : "Chain unavailable"}
            </span>
            <span>SHA-256 / Proof-of-Work</span>
          </div>
          <ReadState result={status.data} error={status.error} />
          <dl className="scan-metrics">
            {[
              ["Latest height", statusData?.height],
              [
                "Pending transfers",
                statusData ? String(statusData.pending) : undefined,
              ],
              [
                "Observed peers",
                statusData ? String(statusData.peers) : undefined,
              ],
              ["Cumulative work", statusData?.chainwork],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value ? formatUnits(value) : "—"}</dd>
              </div>
            ))}
          </dl>
          <div className="scan-overview-grid">
            <section className="scan-activity">
              <div className="scan-section-head">
                <h2>Block activity</h2>
                <span>Transfers / block</span>
              </div>
              {page?.items.length ? (
                <Activity blocks={page.items} />
              ) : (
                <p className="scan-empty">
                  Block activity appears when the node returns blocks.
                </p>
              )}
              <p className="scan-note">
                {page
                  ? `${page.items.length} observed blocks`
                  : "No block sample"}{" "}
                · Heights on the horizontal axis; this is not a time-based chart.
              </p>
            </section>
            <section className="scan-protocol">
              <h2>What this node knows</h2>
              <p>
                Signed transfers, canonical blocks and account state. Inspect
                the commitments behind each record.
              </p>
              <dl>
                <div>
                  <dt>Total confirmed transfers</dt>
                  <dd>Unavailable</dd>
                </div>
                <div>
                  <dt>Block interval / throughput</dt>
                  <dd>Not calculated</dd>
                </div>
                <div>
                  <dt>Validators</dt>
                  <dd>PoW · no validator set</dd>
                </div>
              </dl>
              <Link href="/explorer/validators">
                Read consensus notes <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </section>
          </div>
          <section className="scan-section">
            <div className="scan-section-head">
              <h2>{before ? "Earlier blocks" : "Latest blocks"}</h2>
              <span>Canonical chain / newest first</span>
            </div>
            <ReadState result={blocks.data} error={blocks.error} />
            {page && (
              <>
                {statusData && page.tip !== statusData.tip && (
                  <Notice title="Observations differ">
                    The chain tip differs between reads. Refresh before
                    comparing these records.
                  </Notice>
                )}
                {page.items.length ? (
                  <BlockTable blocks={page.items} />
                ) : (
                  <p className="scan-empty">
                    No mined blocks in this range. Genesis is metadata; mined
                    blocks begin at height 1.
                  </p>
                )}
                <div className="scan-pagination">
                  <span>Observed at height {formatUnits(page.tip_height)}</span>
                  <div>
                    <button
                      disabled={!cursors.length}
                      onClick={() => {
                        setBefore(cursors.at(-1) ?? "");
                        setCursors(cursors.slice(0, -1));
                        setTxPage(0);
                      }}
                    >
                      <ArrowLeft size={14} aria-hidden="true" /> Newer
                    </button>
                    <button
                      disabled={!page.next_before}
                      onClick={() => {
                        setCursors([...cursors, before]);
                        setBefore(page.next_before!);
                        setTxPage(0);
                      }}
                    >
                      Earlier <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
          <section className="scan-section">
            <div className="scan-section-head">
              <h2>Recent transfers</h2>
              <span>Observed canonical inclusion</span>
            </div>
            <p className="scan-note">
              A bounded sample from up to four nonempty blocks on this page.
              This is not a global transaction feed. Open a transfer for its
              current status.
            </p>
            {blocks.isPending || recent.some((q) => q.isPending) ? (
              <Loading />
            ) : (
              <>
                <TransferTable
                  transfers={transfers.slice(txPage * 10, txPage * 10 + 10)}
                />
                <div className="scan-pagination">
                  <span>{transfers.length} transfers in this sample</span>
                  <div>
                    <button
                      disabled={!txPage}
                      onClick={() => setTxPage(txPage - 1)}
                    >
                      Previous transfers
                    </button>
                    <button
                      disabled={(txPage + 1) * 10 >= transfers.length}
                      onClick={() => setTxPage(txPage + 1)}
                    >
                      More transfers
                    </button>
                  </div>
                </div>
              </>
            )}
            {recent.some((q) => q.isError || (q.data && !q.data.ok)) && (
              <Notice title="Partial transfer sample">
                Some block details could not be read. Refresh to retry.
              </Notice>
            )}
            {sampledBlocks.length < recentHeaders.length &&
              !recent.some((q) => q.isPending) && (
                <p className="scan-note">
                  Blocks from differing chain observations are excluded from the
                  transfer sample.
                </p>
              )}
          </section>
        </>
      ) : (
        <>
          <ReadState result={detail.data} error={detail.error} />
          {record && <RecordDetail key={id} record={record} interval={interval} />}
        </>
      )}
      <p className="scan-footnote">
        Single-node observations are not pinned snapshots. No transaction
        timestamps, block byte sizes, hashrate or finality guarantees are
        inferred.
      </p>
    </>
  );
}
export function TransactionFeed() {
  const [auto, setAuto] = useState(true);
  return <>
    <div className="scan-title-row">
      <div><h1>Confirmed transfers</h1><p className="scan-lead">The canonical transaction history reported by this node.</p></div>
      <div className="scan-connection">
        <p>{auto ? "Polling every 12 seconds" : "Automatic refresh paused"}</p>
        <button type="button" aria-pressed={!auto} onClick={() => setAuto(!auto)}>{auto ? "Pause" : "Resume"}</button>
      </div>
    </div>
    <AddressTransfers interval={auto ? 12000 : false} />
  </>;
}
export function MempoolView() {
  const [auto, setAuto] = useState(true);
  const query = useRead<PoolSnapshot>("mempool", "", auto ? 12000 : false);
  const pool = query.data?.ok && !query.isError ? query.data.data : undefined;
  return <>
    {query.data?.mode === "demo" && <div className="scan-demo" role="status"><strong>Demonstration mode</strong><span>Synthetic fixtures. No live node is connected.</span></div>}
    <div className="scan-title-row">
      <div><h1>Pending transfers</h1><p className="scan-lead">This node’s mempool. Acceptance does not guarantee inclusion in a block.</p></div>
      <div className="scan-connection">
        <p>{auto ? "Polling every 12 seconds" : "Automatic refresh paused"}</p>
        <button type="button" aria-pressed={!auto} onClick={() => setAuto(!auto)}>{auto ? "Pause" : "Resume"}</button>
        <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</button>
      </div>
    </div>
    <section className="scan-section">
      <h2>Observed mempool</h2>
      <p>Up to 20 entries ordered by sender and nonce, not arrival time or mining priority. Pending entries can disappear after mining, a restart or reorganization. Open a transaction to check its current status.</p>
      <ReadState result={query.data} error={query.error} />
      {pool && <>
        <p>{pool.total} pending · {formatUnits(pool.bytes)} bytes of node-encoded pool data · showing {pool.items.length}</p>
        {pool.truncated && <Notice title="Partial mempool view">More than 20 entries are pending. This table is a bounded sample, not the full pool.</Notice>}
        {pool.items.length ? <TransferTable transfers={pool.items} caption="Pending transfers observed on this node; not confirmed" /> : <p>No pending transfers on this node at this observation.</p>}
        <Observation record={pool} />
      </>}
    </section>
  </>;
}
function AddressTransfers({ address = "", interval }: { address?: string; interval: number | false }) {
  const client = useQueryClient();
  const [cursor, setCursor] = useState("");
  const [previous, setPrevious] = useState<string[]>([]);
  const resource = address ? "history" : "transactions";
  const query = useRead<AddressHistory>(resource, address, interval, cursor);
  const history = query.data?.ok ? query.data.data : undefined;
  const reset = () => { setCursor(""); setPrevious([]); void client.invalidateQueries({ queryKey: ["node", resource, address] }); };
  return <div className="scan-section">
    {!address && query.data?.mode === "demo" && <div className="scan-demo" role="status"><strong>Demonstration mode</strong><span>Synthetic fixtures. No live node is connected.</span></div>}
    {address ? <h3>Confirmed transfer history</h3> : <h2>Confirmed transfer history</h2>}
    <p>Newest first. Includes incoming, outgoing and self-transfers once. Pending transfers, genesis allocations and mining fees are excluded.</p>
    <ReadState result={query.data} error={query.error} />
    {history && <>
      <p>History through height {formatUnits(history.snapshot_height)}. {address ? "Balance above is a separate current observation." : "New blocks do not shift older pages. A reorganization may require Latest history."}</p>
      {history.items.length ? <TransferTable transfers={history.items.map(item => item.transaction)} /> : <p>No confirmed transfers in this history page.</p>}
      <Observation record={history} />
    </>}
    <div className="scan-pagination">
      {!address && <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</button>}
      <button type="button" onClick={reset}>Latest history</button>
      <button type="button" disabled={!previous.length || query.isFetching} onClick={() => { setCursor(previous.at(-1)!); setPrevious(previous.slice(0, -1)); }}>Newer transfers</button>
      <button type="button" disabled={!history?.next_cursor || query.isFetching} onClick={() => { if (history?.next_cursor) { setPrevious([...previous, cursor]); setCursor(history.next_cursor); } }}>Earlier transfers</button>
    </div>
  </div>;
}
function RecordDetail({ record, interval }: { record: Block | Account | Transaction; interval: number | false }) {
  const [txPage, setTxPage] = useState(0);
  if ("transactions" in record)
    return (
      <section className="scan-section">
        <div className="scan-section-head">
          <h2>Block {formatUnits(record.height)}</h2>
          <span>
            {record.canonical ? "Canonical at this observation" : "Side branch"}
          </span>
        </div>
        <Fields
          rows={[
            ["Block hash", <HashValue key="id" value={record.id} full />],
            ["Timestamp · Unix seconds", record.timestamp ?? "Not present in this network"],
            [
              "Parent hash",
              <HashValue
                key="parent"
                value={record.parent}
                kind="block"
                full
              />,
            ],
            [
              "Miner",
              <HashValue
                key="miner"
                value={record.miner}
                kind="address"
                full
              />,
            ],
            [
              "Transaction commitment",
              <HashValue key="root" value={record.transaction_root} full />,
            ],
            [
              "State root",
              <HashValue key="state" value={record.state_root} full />,
            ],
            ["Target", <HashValue key="target" value={record.target} full />],
            ["Chain ID", record.chain_id],
            ["Nonce", formatUnits(record.nonce)],
            ["Transfer count", record.transaction_count],
          ]}
        />
        <div className="scan-pagination">
          <span>
            Adjacent canonical heights{" "}
            {record.canonical ? "" : "(not side-branch ancestry)"}
          </span>
          <div>
            {BigInt(record.height) > 1n && (
              <Link href={`/explorer/block/${BigInt(record.height) - 1n}`}>
                <ArrowLeft size={14} aria-hidden="true" /> Previous block
              </Link>
            )}
            {BigInt(record.height) < BigInt(record.tip_height) && (
              <Link href={`/explorer/block/${BigInt(record.height) + 1n}`}>
                Next block <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
        <h2 className="scan-subheading">Included transfers</h2>
        <TransferTable
          transfers={record.transactions.slice(txPage * 10, txPage * 10 + 10)}
        />
        <div className="scan-pagination">
          <span>
            Page {txPage + 1} of{" "}
            {Math.max(1, Math.ceil(record.transactions.length / 10))}
          </span>
          <div>
            <button disabled={!txPage} onClick={() => setTxPage(txPage - 1)}>
              Previous
            </button>
            <button
              disabled={(txPage + 1) * 10 >= record.transactions.length}
              onClick={() => setTxPage(txPage + 1)}
            >
              Next
            </button>
          </div>
        </div>
        <Observation record={record} />
      </section>
    );
  if ("balance" in record)
    return (
      <section className="scan-section">
        <h2>Confirmed account state</h2>
        <Fields
          rows={[
            ["Address", <HashValue key="a" value={record.address} full />],
            ["Confirmed balance", <Amount key="balance" value={record.balance} tip={record.tip} />],
            ["Locked mining rewards", record.locked_rewards === undefined ? "Not reported" : <Amount key="locked" value={record.locked_rewards} tip={record.tip} />],
            ["Next nonce", formatUnits(record.nonce)],
            [
              "Account state",
              record.exists
                ? "Present on this node"
                : "No confirmed account state",
            ],
          ]}
        />
        <AddressTransfers key={record.address} address={record.address} interval={interval} />
        <Observation record={record} />
      </section>
    );
  const tx = record.transaction;
  return (
    <section className="scan-section">
      <div className="scan-section-head">
        <h2>Signed transfer</h2>
        <span>
          {record.status === "confirmed"
            ? "Confirmed inclusion"
            : "Pending in this node’s mempool"}
        </span>
      </div>
      <Fields
        rows={[
          ["Transaction hash", <HashValue key="id" value={tx.id} full />],
          ["Status", record.status],
          [
            "Sender",
            <HashValue key="s" value={tx.sender} kind="address" full />,
          ],
          [
            "Recipient",
            <HashValue key="r" value={tx.recipient} kind="address" full />,
          ],
          ["Amount", <Amount key="amount" value={tx.amount} chainId={tx.chain_id} />],
          ["Fee", <Amount key="fee" value={tx.fee} chainId={tx.chain_id} />],
          ["Nonce", formatUnits(tx.nonce)],
          ["Chain ID", tx.chain_id],
          [
            "Signature · Ed25519",
            <HashValue key="sig" value={tx.signature} full />,
          ],
          ...(record.block
            ? ([
                [
                  "Block",
                  <Link key="b" href={`/explorer/block/${record.block}`}>
                    {record.height}
                  </Link>,
                ],
                ["Confirmations", record.confirmations],
              ] as [string, React.ReactNode][])
            : []),
        ]}
      />
      <p className="scan-note">
        Signature bytes are reported by the node; this explorer does not
        independently verify signatures. Pending is not confirmation. An absent
        record is unknown, not necessarily rejected.
      </p>
      <Observation record={record} />
    </section>
  );
}
function Observation({
  record,
}: {
  record: { tip: string; tip_height: string };
}) {
  return (
    <p className="scan-observation">
      Read at height {formatUnits(record.tip_height)} · Tip{" "}
      <HashValue value={record.tip} kind="block" />
    </p>
  );
}
export function SearchResults({ input }: { input: string }) {
  const parsed = parseSearch(input);
  const hash = parsed?.kind === "hash" ? parsed.value : "";
  const block = useRead<Block>("block", hash, false, "", !!hash);
  const tx = useRead<Transaction>("tx", hash, false, "", !!hash);
  const account = useRead<Account>("address", hash, false, "", !!hash);
  const client = useQueryClient();
  if (!hash)
    return (
      <Notice title="Invalid search">
        Enter a block height or 64 hexadecimal characters in the search field.
      </Notice>
    );
  return (
    <section className="scan-section">
      {[block.data, tx.data, account.data].some(result => result?.mode === "demo") && (
        <div className="scan-demo" role="status">
          <strong>Demonstration mode</strong>
          <span>Synthetic fixtures. Search matches are not live network records.</span>
        </div>
      )}
      <h1>Resolve a hash.</h1>
      <p className="scan-lead">
        Block IDs, transfer IDs and addresses have the same format. Choose the
        record you mean.
      </p>
      <HashValue value={hash} full />
      {[
        { title: "Block", kind: "block", query: block },
        { title: "Transaction", kind: "tx", query: tx },
        { title: "Address", kind: "address", query: account },
      ].map(({ title, kind, query }) => (
        <div className="scan-search-result" key={kind}>
          <h2>{title}</h2>
          <div>
            {query.isPending ? (
              <p>Checking node…</p>
            ) : query.data?.ok ? (
              <>
                <p>
                  {kind === "address" && account.data?.ok
                    ? account.data.data.exists
                      ? "Confirmed account state found"
                      : "Valid address; no confirmed account state"
                    : "Record found"}
                </p>
                <Link href={`/explorer/${kind}/${hash}`}>
                  Inspect {title.toLowerCase()}{" "}
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </>
            ) : (
              <p>
                {query.data && !query.data.ok
                  ? query.data.message
                  : "Node read failed. Retry the search."}
              </p>
            )}
          </div>
        </div>
      ))}
      <button
        className="scan-button"
        onClick={() => void client.invalidateQueries({ queryKey: ["node"] })}
      >
        Retry search
      </button>
    </section>
  );
}
