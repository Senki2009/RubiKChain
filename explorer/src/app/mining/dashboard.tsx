"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Sun,
  Unplug,
} from "lucide-react";
import {
  blocksResponse,
  statusResponse,
  readMining,
  publicAddress,
  selectBlocks,
  POLL_MS,
} from "@/lib/mining";
import type { Status } from "@/lib/node-api";
import { MiningControl } from "./control";

import { NetworkPanel } from "@/components/network";

const docs = "https://github.com/Senki2009/RubiKChain/blob/main/docs/api.md";
type Props = { demo: boolean; initialAddress: string; operator: boolean };
type Event = { time: string; message: string };
const short = (value: string) => `${value.slice(0, 10)}…${value.slice(-8)}`;
const integer = (value: string) => BigInt(value).toLocaleString("en-US");
const time = (value: number) =>
  new Date(value).toLocaleTimeString("en-GB", { hour12: false });

function Hash({
  value,
  address = false,
}: {
  value: string;
  address?: boolean;
}) {
  return (
    <Link
      className="m-hash"
      title={value}
      aria-label={`${short(value)} — ${address ? "address" : "block"} ${value} in RubikScan`}
      href={`/explorer/${address ? "address" : "block"}/${value}`}
    >
      {short(value)}
      <ArrowUpRight size={12} aria-hidden="true" />
    </Link>
  );
}
function Skeleton() {
  return <span className="m-skeleton" aria-label="Loading data" />;
}
function Dashboard({ demo, initialAddress, operator }: Props) {
  const queryClient = useQueryClient();
  const [auto, setAuto] = useState(true);
  const [dark, setDark] = useState(false);
  const [address, setAddress] = useState(initialAddress);
  const [draft, setDraft] = useState(initialAddress);
  const [addressError, setAddressError] = useState("");
  const [copy, setCopy] = useState("");
  const [found, setFound] = useState(false);
  const [cursors, setCursors] = useState<string[]>([""]);
  const [sort, setSort] = useState<"height" | "transaction_count">("height");
  const [ascending, setAscending] = useState(false);
  const [events, setEvents] = useState<Event[]>([]);
  const previous = useRef<{ status?: Status; failed: boolean }>({
    failed: false,
  });
  const cursor = cursors.at(-1)!;
  const status = useQuery({
    queryKey: ["mining", "status"],
    queryFn: ({ signal }) => readMining("status", statusResponse, signal),
    refetchInterval: auto ? POLL_MS : false,
  });
  const blocks = useQuery({
    queryKey: ["mining", "blocks", cursor],
    queryFn: ({ signal }) =>
      readMining("blocks", blocksResponse, signal, cursor),
    refetchInterval: auto && !cursor ? POLL_MS : false,
  });
  const data = status.data?.data;
  const page = blocks.data?.data;
  const rows = selectBlocks(page?.items ?? [], address, found, sort, ascending);
  const failed = status.isError;
  const connection = failed
    ? data
      ? "Disconnected"
      : "Error"
    : data
      ? demo
        ? "Demo snapshot"
        : "Connected"
      : "Connecting";
  useEffect(() => {
    const prev = previous.current;
    const messages: string[] = [];
    if (failed && !prev.failed)
      messages.push("Node connection lost. Refresh to retry.");
    if (!failed && data) {
      if (prev.failed) messages.push("Node connection restored.");
      else if (!prev.status)
        messages.push(
          demo
            ? "Demo snapshot loaded. Synthetic data."
            : "First node observation received.",
        );
      if (prev.status && prev.status.chain_id !== data.chain_id)
        messages.push(`Network changed to chain ${data.chain_id}.`);
      else if (prev.status && prev.status.tip !== data.tip)
        messages.push(
          prev.status.height === data.height
            ? "Chain tip changed at the same height."
            : `Chain height changed: ${prev.status.height} → ${data.height}.`,
        );
    }
    previous.current = { status: data ?? prev.status, failed };
    if (messages.length)
      setEvents((old) =>
        [
          ...messages.map((message) => ({
            time: new Date().toISOString(),
            message,
          })),
          ...old,
        ].slice(0, 20),
      );
  }, [data, failed, demo]);
  useEffect(() => {
    try {
      setDark(localStorage.getItem("rubik-mining-theme") === "dark");
    } catch {
      /* Storage is optional. */
    }
  }, []);
  const toggleTheme = () => {
    setDark((v) => !v);
    try {
      localStorage.setItem("rubik-mining-theme", dark ? "light" : "dark");
    } catch {
      /* Storage is optional. */
    }
  };
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["node", "network", "mining"] });
    void status.refetch();
    void blocks.refetch();
  };
  const changeSort = (field: typeof sort) => {
    if (sort === field) setAscending((v) => !v);
    else {
      setSort(field);
      setAscending(false);
    }
  };
  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopy("Address copied");
    } catch {
      setCopy("Copy unavailable. Select the address to copy manually.");
    }
  };
  const metric = (value?: string) =>
    value !== undefined ? value : status.isPending ? <Skeleton /> : "—";
  return (
    <div className="mining" data-theme={dark ? "dark" : "light"}>
      <a className="skip-link" href="#mining-main">
        Skip to monitoring
      </a>
      <div className="m-shell">
        <header className="m-header">
          <Link href="/" className="m-brand">
            <Box size={29} strokeWidth={1.5} aria-hidden="true" />
            <span>
              RubikChain<span className="m-red">.</span>
              <small>Mining</small>
            </span>
          </Link>
          <nav aria-label="Mining navigation">
            <a href="#overview">Overview</a>
            <a href="#blocks">Blocks</a>
            <a href="#node">Node status</a>
            <Link href="/explorer">
              RubikScan <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
            <a href={docs}>
              Documentation <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          </nav>
          <button
            className="m-icon-button"
            onClick={toggleTheme}
            aria-label={dark ? "Use light theme" : "Use dark theme"}
          >
            {dark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </header>
        {demo && (
          <aside className="m-demo" aria-label="Data source">
            <strong>Demo Mode</strong>
            <span>Synthetic fixtures · No connection to a live node</span>
          </aside>
        )}
        <main id="mining-main">
          <section
            id="overview"
            className="m-overview"
            aria-labelledby="overview-title"
          >
            <div className="m-title-row">
              <div>
                <h1 id="overview-title">
                  Mining overview<span className="m-red">.</span>
                </h1>
                <p>Your node. Your observations. One clear view.</p>
              </div>
              <span className="m-readonly">Local node operations</span>
            </div>
            <div className="m-connection">
              <div className="m-connection-label" role="status">
                <span
                  className={`m-dot ${failed ? "is-error" : data ? "is-connected" : ""}`}
                />
                {connection}
                {data && failed && (
                  <strong className="m-stale">Stale data</strong>
                )}
              </div>
              <span className="m-muted">
                {demo ? "Fixture adapter" : "Configured RubikChain node"}
              </span>
              <span className="m-update">
                Last successful read{" "}
                <time
                  dateTime={
                    status.dataUpdatedAt
                      ? new Date(status.dataUpdatedAt).toISOString()
                      : undefined
                  }
                >
                  {status.dataUpdatedAt ? time(status.dataUpdatedAt) : "—"}
                </time>
              </span>
              <div className="m-controls">
                <button onClick={() => setAuto((v) => !v)} aria-pressed={!auto}>
                  {auto ? <Pause size={14} /> : <Play size={14} />}
                  {auto ? "Pause updates" : "Resume updates"}
                </button>
                <button
                  onClick={refresh}
                  disabled={status.isFetching || blocks.isFetching}
                >
                  <RefreshCw size={14} />
                  {status.isFetching || blocks.isFetching
                    ? "Updating"
                    : "Refresh"}
                </button>
              </div>
            </div>
            {operator ? <MiningControl demo={demo} /> : (
              <section className="m-mining-control" aria-label="Read-only website">
                <h2>Read-only website</h2>
                <p>Explore test-network activity. Mining controls and worker details are available only in the local operator application.</p>
              </section>
            )}
            {failed && (
              <div className="m-error" role="alert">
                <Unplug size={18} aria-hidden="true" />
                <div>
                  <strong>
                    {data
                      ? "Connection lost. Showing the last successful observation."
                      : "Unable to read the node."}
                  </strong>
                  <p>{status.error.message}</p>
                </div>
              </div>
            )}
            <div className="m-summary">
              <div className="m-height">
                <h2>Blockchain height</h2>
                <div className="m-height-value">
                  {data && data.height !== "0" ? (
                    <Link href={`/explorer/block/${data.height}`}>
                      {integer(data.height)}
                      <ArrowUpRight
                        size={23}
                        aria-label="Open block in RubikScan"
                      />
                    </Link>
                  ) : (
                    metric(data?.height)
                  )}
                </div>
                <p>
                  {failed
                    ? "Last known canonical height"
                    : "Canonical chain observation"}
                </p>
              </div>
              <dl className="m-facts">
                <div>
                  <dt>Mining difficulty</dt>
                  <dd>
                    {metric(data ? data.difficulty_policy === "epoch_60_v1" ? `${data.next_work} work / block` : `${data.difficulty_bits} initial bits` : undefined)}
                  </dd>
                  <dd className="m-fact-note">
                    {data?.difficulty_policy === "epoch_60_v1" ? "Retargeted · SHA-256 PoW" : data?.difficulty_policy === "fixed" ? "Fixed difficulty · SHA-256 PoW" : "Difficulty policy not reported"}
                  </dd>
                </div>
                <div>
                  <dt>Blocks found · all time</dt>
                  <dd className="m-unavailable">Not available</dd>
                  <dd className="m-fact-note">
                    The node has no miner history index.
                  </dd>
                </div>
              </dl>
            </div>
            <NetworkPanel scope="mining" interval={auto ? POLL_MS : false} />
            <div className="m-miner">
              <div>
                <h2>Miner address</h2>
                <p>Observe a public address. Ownership is not verified.</p>
              </div>
              <div className="m-miner-content">
                {address ? (
                  <div className="m-address-row">
                    <code title={address}>{address}</code>
                    <button
                      className="m-icon-button"
                      onClick={copyAddress}
                      aria-label="Copy miner address"
                    >
                      {copy === "Address copied" ? (
                        <Check size={17} />
                      ) : (
                        <Copy size={17} />
                      )}
                    </button>
                    <Link
                      className="m-icon-button"
                      href={`/explorer/address/${address}`}
                      aria-label="Open miner in RubikScan"
                    >
                      <ArrowUpRight size={18} />
                    </Link>
                  </div>
                ) : (
                  <p className="m-muted">No miner address selected.</p>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = publicAddress.safeParse(draft.trim());
                    if (!parsed.success) {
                      setAddressError(parsed.error.issues[0].message);
                      return;
                    }
                    setAddress(parsed.data);
                    setAddressError("");
                    setCopy("");
                  }}
                >
                  <label className="m-sr-only" htmlFor="miner-address">
                    Public miner address
                  </label>
                  <input
                    id="miner-address"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="64-character public address"
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={64}
                    aria-invalid={!!addressError}
                    aria-describedby={
                      addressError ? "address-error" : undefined
                    }
                  />
                  <button type="submit">
                    Observe address <ChevronRight size={15} />
                  </button>
                </form>
                {addressError && (
                  <p id="address-error" className="m-validation" role="alert">
                    {addressError}
                  </p>
                )}
                <p className="m-copy-status" role="status">
                  {copy}
                </p>
              </div>
            </div>
          </section>
          <section
            id="blocks"
            className="m-blocks"
            aria-labelledby="blocks-title"
          >
            <div className="m-section-heading">
              <div>
                <h2 id="blocks-title">Block observations</h2>
                <p>
                  Ten canonical blocks per page. Miner matches apply to this
                  page only.
                </p>
              </div>
              <span className="m-page-label">
                Page {cursors.length}
                {blocks.isError
                  ? " · Stale / unavailable"
                  : cursor
                    ? " · Historical page"
                    : " · Latest page"}
              </span>
            </div>
            <div className="m-table-tools">
              <div
                className="m-tabs"
                role="group"
                aria-label="Filter observed blocks"
              >
                <button aria-pressed={!found} onClick={() => setFound(false)}>
                  Latest blocks
                </button>
                <button aria-pressed={found} onClick={() => setFound(true)}>
                  Found by address
                  {address && page
                    ? ` (${page.items.filter((b) => b.miner === address).length})`
                    : ""}
                </button>
              </div>
              <span className="m-muted">
                {page
                  ? `Observed at height ${integer(page.tip_height)}`
                  : "Waiting for block data"}
              </span>
            </div>
            {blocks.isError && (
              <div className="m-error" role="alert">
                {blocks.error.message}{" "}
                {page ? "This page is stale." : "No page is available."}
              </div>
            )}
            <div
              className="m-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Scrollable block observations"
            >
              <table>
                <caption className="m-sr-only">
                  Canonical block observations. Sorting applies only to this
                  loaded page. Timestamps appear only for timed networks.
                </caption>
                <thead>
                  <tr>
                    <th
                      aria-sort={
                        sort === "height"
                          ? ascending
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button onClick={() => changeSort("height")}>
                        Height{" "}
                        {sort === "height" &&
                          (ascending ? (
                            <ArrowUp size={13} />
                          ) : (
                            <ArrowDown size={13} />
                          ))}
                      </button>
                    </th>
                    <th>Block hash</th>
                    <th>Timestamp · Unix seconds</th>
                    <th>Miner address</th>
                    <th
                      aria-sort={
                        sort === "transaction_count"
                          ? ascending
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button onClick={() => changeSort("transaction_count")}>
                        Transactions{" "}
                        {sort === "transaction_count" &&
                          (ascending ? (
                            <ArrowUp size={13} />
                          ) : (
                            <ArrowDown size={13} />
                          ))}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {blocks.isPending ? (
                    Array.from({ length: 5 }, (_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 5 }, (_, j) => (
                          <td key={j}>
                            <Skeleton />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : !rows.length ? (
                    <tr>
                      <td colSpan={5}>
                        <div className="m-empty">
                          <Box size={25} strokeWidth={1.3} aria-hidden="true" />
                          <strong>
                            {blocks.isError
                              ? "Block data unavailable"
                              : found && !address
                                ? "Select a miner address"
                                : found
                                  ? "No matching blocks on this page"
                                  : "No blocks to show"}
                          </strong>
                          <p>
                            {blocks.isError
                              ? "Refresh to retry the node read."
                              : found
                                ? "Other pages may contain matches. All-time miner history is not available."
                                : "Genesis is metadata. The first mined block will appear here."}
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    rows.map((block) => (
                      <tr key={block.id}>
                        <td>
                          <Link
                            className="m-block-height"
                            href={`/explorer/block/${block.height}`}
                          >
                            {integer(block.height)}
                          </Link>
                        </td>
                        <td>
                          <Hash value={block.id} />
                        </td>
                        <td
                          className={block.timestamp === undefined ? "m-unavailable" : undefined}
                          title="Unix seconds, when present in the block header"
                        >
                          {block.timestamp ?? "Not present"}
                        </td>
                        <td>
                          <Hash value={block.miner} address />
                        </td>
                        <td>{integer(block.transaction_count)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="m-pagination">
              <p>Sorted within this page · Timestamps depend on the genesis policy</p>
              <div>
                <button onClick={() => setCursors([""])} disabled={!cursor}>
                  Latest
                </button>
                <button
                  aria-label="Previous block page"
                  onClick={() => setCursors((v) => v.slice(0, -1))}
                  disabled={cursors.length === 1 || blocks.isFetching}
                >
                  <ChevronLeft size={16} />
                </button>
                <span>{cursors.length}</span>
                <button
                  aria-label="Next block page"
                  onClick={() => {
                    if (page?.next_before)
                      setCursors((v) => [...v, page.next_before!]);
                  }}
                  disabled={
                    !page?.next_before || blocks.isFetching || blocks.isError
                  }
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </section>
          <div className="m-bottom">
            <section id="node" aria-labelledby="node-title">
              <div className="m-section-heading">
                <h2 id="node-title">Node information</h2>
                <span className="m-muted">
                  {failed ? "Last known state" : "Node observation"}
                </span>
              </div>
              <dl className="m-node-fields">
                <div>
                  <dt>Connection</dt>
                  <dd>{connection}</dd>
                </div>
                <div>
                  <dt>Network identifier</dt>
                  <dd>{metric(data ? `Chain ${data.chain_id}` : undefined)}</dd>
                </div>
                <div>
                  <dt>Chain height</dt>
                  <dd>{metric(data ? integer(data.height) : undefined)}</dd>
                </div>
                <div>
                  <dt>Connected peers</dt>
                  <dd>{metric(data ? String(data.peers) : undefined)}</dd>
                </div>
                <div>
                  <dt>Node version</dt>
                  <dd className="m-unavailable">Not available</dd>
                </div>
                <div>
                  <dt>Last known block</dt>
                  <dd>
                    {data ? (
                      data.height === "0" ? (
                        "Genesis metadata"
                      ) : (
                        <Hash value={data.tip} />
                      )
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
              </dl>
            </section>
            <section aria-labelledby="activity-title">
              <div className="m-section-heading">
                <h2 id="activity-title">Observation log</h2>
                <span className="m-muted">This session</span>
              </div>
              <p className="m-log-note">
                {demo
                  ? "Local observations of synthetic fixtures."
                  : "Events recorded from successful reads and connection changes."}
              </p>
              <ol className="m-log">
                {events.length ? (
                  events.map((event, i) => (
                    <li key={`${event.time}-${i}`}>
                      <time dateTime={event.time}>
                        {time(Date.parse(event.time))}
                      </time>
                      <span>{event.message}</span>
                    </li>
                  ))
                ) : (
                  <li>Waiting for the first observation.</li>
                )}
              </ol>
            </section>
          </div>
        </main>
        <footer className="m-footer">
          <Link href="/">
            RubikChain<span className="m-red">.</span>
          </Link>
          <span>
            {auto
              ? "Polling every 12 seconds while this tab is active"
              : "Automatic updates paused"}{" "}
            · Monitoring polls independently of mining control
          </span>
          <a href={docs}>
            API reference <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </footer>
        <noscript>
          <p>
            Enable JavaScript to query the node and update this monitoring
            panel.
          </p>
        </noscript>
      </div>
    </div>
  );
}
export function MiningDashboard(props: Props) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: 0, refetchOnWindowFocus: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <Dashboard {...props} />
    </QueryClientProvider>
  );
}
