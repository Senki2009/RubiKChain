# RubikChain Mining Dashboard API

Implemented at `/mining` in `explorer/`. Source of truth: `docs/api.md`,
`docs/mining-panel-contract.md` and existing `explorer/src/lib/node-api.ts`.
No Rust files or existing explorer routes are changed.

## Configuration and data flow

Browser → same-origin `GET /api/mining` → configured Rust node. Only the server
reads `RUBIK_NODE_URL` (default `http://127.0.0.1:42001`). The destination cannot
be supplied through browser input. Credentials, query strings, URL fragments,
non-root paths and non-HTTP origins are rejected by the shared adapter. Redirects
are rejected, reads time out after 4 seconds, and responses are capped at 2 MiB.
Node URLs and upstream error details are not exposed to the browser.

`RUBIK_MINING_MODE=live` is the default. `demo` explicitly selects the separate
`mining-demo.ts` adapter and a permanent Demo Mode banner, including during errors.
It shares RubikScan fixtures, never falls back from live to demo, and does not
generate simulated realtime events. Set `RUBIK_EXPLORER_MODE=demo` too for linked
fixture details; in live mode both panels read the same node. Optional
`RUBIK_MINER_ADDRESS` supplies a public observation address only.

## Implemented read-only resources

| Browser request | Existing node request | Result |
| --- | --- | --- |
| `/api/mining?resource=status` | `/v1/status` | Validated status |
| `/api/mining?resource=blocks` | `/v1/blocks?limit=10` | Latest canonical page |
| `/api/mining?resource=blocks&before=H` | `/v1/blocks?limit=10&before=H` | Earlier canonical page, exclusive cursor |

Only GET is exported; mutations receive 405. Invalid resource/cursor receives
400, failed/invalid upstream reads 503/502. Errors contain a safe `message`;
successful responses are `{mode: "live" | "demo", data: ...}`. All responses use
`Cache-Control: no-store`. Zod and shared semantic parsers validate responses
on the server and browser. Invalid JSON/schema data is an error, never telemetry.

Status uses decimal-string `chain_id`, `height`, `chainwork`, and 64-hex `tip`,
`genesis`, `state_root`; numeric bounded `difficulty_bits`, `peers`, `pending`.
Block pages use `items`, nullable `next_before`, `tip`, `tip_height`.
Items contain `height`, `id`, `miner`, `transaction_count`, parent and commitments.
Heights/counts remain decimal strings; BigInt handles comparisons and formatting.
No JavaScript Number conversion of u64 heights/work is used.

## Observation semantics

- Polling: 12 seconds, paused in background tabs, manually pausable/retryable.
- Status and block reads are independent; they are not an atomic combined snapshot.
- A failed query retains its own last success and marks it stale. Last successful
  status read is shown as a local wall-clock time; it is not block time or node uptime.
- Older block pages are read on demand, at most ten records per request. Their
  observed height is shown. Sorting and address matches cover that page only.
  No whole-chain client scan or global miner count is inferred.
- Pages are not pinned between requests. Use Latest after a reorganization to
  restart. Links by hash inspect the exact observed record, which may have left
  the canonical chain; confirmations are not finality.
- Session events describe observed connection loss/restoration, first successful
  read, network changes and tip/height changes. A height jump is not a count of
  newly mined blocks. No events are seeded from fictional history.
- Legacy blocks have no timestamp; timed blocks expose Unix seconds. Node version
  and all-time miner blocks remain unavailable.
  Summary responses do not supply per-record status; no status column is invented.
- Addresses are public filters, not proof of ownership. Monetary metadata is
  displayed separately from process-local measurements. Optional start/stop and
  CPU controls use the protected operator extension below.

## Future backend capabilities (proposals, not existing endpoints)

A global found-block table requires a bounded, server-indexed miner history
resource with an exact canonical total, address, block records, explicit ordering,
opaque snapshot-bound cursor, next cursor and reorganization invalidation semantics.
The current account transaction index excludes miner fee credits and cannot serve
as mining history. Do not derive earnings from account balance.

Timed genesis exposes timestamp seconds and next-block target/work; legacy genesis
does not have timestamps. Node version still requires a documented status field.

`readMining` and TanStack Query isolate transport from presentation. A future
authenticated SSE/WebSocket observer can validate events and invalidate these
queries, retaining polling as a negotiated fallback. No streaming endpoint or
fictional realtime is implemented. Mining controls use the separate capability
route below and are outside the public read-only monitoring API.

## Local verification

From `explorer/`: `npm run typecheck`, `npm test`, `npm run build`, then
`npx playwright test --config playwright.mining.config.ts`. Tests cover parsing
above JavaScript's safe integer range, address/page filtering, server pagination,
malformed responses, initial failure, stale retention/recovery, empty/loading
states, pause, clipboard, theme, accessibility and responsive layout.

## Local operator extension

The panel now optionally controls **one** local node via `GET/POST /api/mining/control`.
All original `/api/mining?resource=...` monitoring reads remain read-only.
The operator route is disabled in demo and without a server capability. See
`explorer/README.md` for loopback-only deployment and configuration.

Rust `GET /v1/mining` requires `Authorization: Bearer <64-hex-token>` and returns
`{enabled, miner, backend, tick_ms, hashes_per_tick, telemetry, external_blocks_accepted}`.
`backend` is `cpu` (default) or `external`, configured at node startup. External
mode hides built-in CPU controls/metrics in the panel; Start/Stop gates the
[worker API](docs/worker-api.md) with the same capability. POST accepts a nonempty
subset of `enabled` (boolean), `tick_ms` (integer 10–60000), `hashes_per_tick`
(integer 1–4096). Unknown fields are rejected. A validated update is applied in
one actor command and returns the acknowledged full state. Configuration is
runtime-only. No GPU, pool, reward emission, payout-address changes or remote
process execution is implied. Repeated desired-state commands are idempotent.

`telemetry` contains decimal-string `attempts`, `blocks_found`, `uptime_ms`,
`enabled_ms` and nullable decimal-string `average_hps`. The average is actual
attempts divided by enabled wall time (including scheduling/timestamp waits),
rounded down to whole H/s. It excludes pauses and freezes when stopped. All
counters reset on restart; locally found blocks are not canonical reward totals.
See [exact semantics](docs/api.md#local-mining-operator-api). The UI polls every
five seconds, validates integer precision and hides unconfirmed measurements on
connection errors. Older nodes may omit telemetry; controls remain usable.
