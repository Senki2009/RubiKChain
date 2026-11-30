# RubiKChain interfaces

## CLI

`rubik-node init-node <spec.json> <new-directory>` creates an operator config and
public genesis manifest without starting a node or loading wallet keys.
`rubik-node check-config <config.json>` validates and prints a public summary
without opening the database or network. See [operator setup](testnet-operations.md).

`rubik-node demo <database.redb>` creates/opens the v1 test chain, replays all
branches, signs one fixture transfer, mines at difficulty 8 with at most 1,000,000
attempts, appends the block and prints height, ID, work, nonce and balances.
It exits nonzero on errors (including mining budget exhaustion). Existing v0
files fail genesis validation. Alice eventually exhausts her finite allocation.

## Rust

* `Genesis::ledger()` validates allocations and fixed difficulty.
* `Transaction::sign/verify`, `State::execute`: signatures and atomic transfer rules.
* `Block::candidate`, `Block::mine`: construct and mine; candidate is not yet accepted.
* `Ledger::apply`: validate a child against its parent state and accumulate work.
* `Chain::insert`: validate a branch and update maximum-work selection; returns whether tip changed.
* `Chain::state_at`, `block_by_hash`, `canonical_block`: inspect branches and winning ancestry.
* `ChainStore::open/append`: verified replay and durable branch insertion.
* `ChainStore::block(height)`: canonical block; height 0 has no ordinary block.
* `wire::transaction/block`: bounded JSON parsing; semantic validation still required.

Run `cargo doc --workspace --no-deps`. Ledger construction fields are trusted Rust
interfaces, not remote input. External payloads must use bounded decoding.

## HTTP API (local development)

The CLI enables Axum when config contains:

```json
"api": {
  "listen": "127.0.0.1:42001",
  "allowed_origins": ["http://localhost:3000", "http://127.0.0.1:3000"]
}
```

Omitting `api` or setting it to null disables HTTP. Only loopback bindings are
accepted. `init-testnet` creates API ports 42001–42003 and a `transfer-http.json`
fixture. Existing RubiKChain v1 databases remain compatible.

| Method and route | Result |
| --- | --- |
| GET `/v1/status` | Chain ID, genesis, difficulty, tip, chainwork, state root, mempool and observed peer counts |
| GET `/v1/mempool?limit=20` | Bounded pending transfer sample (1–20), total entry count, encoded bytes, truncation flag and observed chain tip |
| GET `/v1/blocks?limit=10&before=100` | Canonical block summaries descending, excluding `before`; limit 1–20 |
| GET `/v1/blocks/{height-or-hash}` | Full block, transactions and `canonical` flag; hash may identify a side branch |
| GET `/v1/accounts/{address}` | Confirmed balance and next nonce; absent account returns `exists:false`, balance/nonce `"0"` |
| GET `/v1/accounts/{address}/transactions?limit=10&cursor=...` | Indexed canonical transfers, newest height and transaction position first; limit 1–20 |
| GET `/v1/transactions/{hash}` | Pending or canonically confirmed transaction; confirmed includes block, height and confirmations |
| GET `/v1/transactions?limit=10&cursor=...` | All canonical transfers with indexed, snapshot-bound pagination; pending transfers are excluded |
| POST `/v1/transactions` | Validate signed transfer and admit to mempool; HTTP 202 with ID and `status:pending` |

Hashes, public keys and signatures are hexadecimal without `0x`. Chain IDs,
heights, nonces, amounts, fees and work are decimal **strings**, preserving u64/u128
precision in JavaScript. Bounded counts (peers, pending, difficulty) are numbers.
POST requires `application/json` and exactly `chain_id`, `sender`, `recipient`,
`amount`, `fee`, `nonce`, `signature`; numeric fields are canonical unsigned decimal
strings (no sign or leading zeros). This differs from CLI/P2P wire JSON arrays.
Signing bytes and transaction IDs remain unchanged; the server never holds keys.

```powershell
# Start the generated nodes without the startup transfer argument, then:
Invoke-RestMethod http://127.0.0.1:42001/v1/status
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:42001/v1/transactions `
  -ContentType application/json -InFile testnet/transfer-http.json
Invoke-RestMethod 'http://127.0.0.1:42001/v1/blocks?limit=5'
```

Block/account/transaction/list responses include `tip` and `tip_height` from the
same actor read. Pages return `next_before` (exclusive cursor) or null. Pages are
not pinned snapshots across requests: clients must refresh after a reorg. Height
0 represents genesis metadata, not an ordinary block, and returns 404. An unknown
transaction, or a side-branch transaction absent from the current pool, returns
404. After a reorg a disconnected transfer can become pending, confirmed in a new
block, or absent if invalid for the new state. A confirmation count is not finality.

### Mempool observation

`GET /v1/mempool` returns `items` (signed transfer objects), `total` (bounded
number), `bytes` (decimal string), `truncated` (boolean), `tip` and `tip_height`.
The entire result is one actor read. Entries are ordered by sender bytes and then
nonce, not arrival time or mining priority. `bytes` counts the node's serialized
pool entries, not block size or network traffic. If more than `limit` entries
exist, only the first entries are returned with `truncated:true`; there is no
pagination or promise of a stable pool between requests. Pending entries are
volatile, disappear on restart, and may leave or re-enter the pool after mining
or reorganization. Absence is not evidence of confirmation; query the transaction
endpoint for current pending/confirmed status. This endpoint does not submit or
cancel transfers and never exposes private keys.

### Confirmed transfer history

The global `GET /v1/transactions` feed uses the same page shape and cursor rules
below, with `address:null`. It includes transfers from all accounts, once per
canonical inclusion. Empty blocks do not produce entries. Its ordered index is
updated on reorganizations and rebuilt at startup, just like the address index.

`GET /v1/accounts/{address}/transactions` returns `address`, `snapshot`,
`snapshot_height`, `tip`, `tip_height`, `items` and nullable `next_cursor`.
Each item contains `transaction` (the full signed transfer), `status:confirmed`,
`block`, `height`, `index` (zero-based position, decimal string), and `confirmations`.
Ordering is descending `(height, index)`. Self-transfers occur once. Pending
transfers, genesis allocations and miner fee credits are not history entries.
An unknown address returns an empty page, not 404.

The first page anchors its history cutoff to the current canonical tip. Pass
`next_cursor` unchanged as the next request's `cursor`. Its v1 encoding is
`<snapshot-hash>:<exclusive-height>:<exclusive-index>`. Extensions do not shift
the cutoff; confirmations and `tip` still describe the current actor read.
If the anchor is no longer canonical, the node returns HTTP 409. Discard all
pages and restart without a cursor. This is a bounded canonical history view,
not a permanently available historical snapshot. Balance is read separately.

The in-memory address index updates with canonical branch changes and is rebuilt
from validated stored blocks at startup. No database migration or consensus
encoding change is required. Reads seek into an address's ordered index and
fetch at most `limit + 1` entries, without scanning the chain.

Body limit is 4096 bytes, timeout 5 seconds, at most 32 active request handlers
and 120 requests per one-second window shared by clients. Resource pressure returns
429, unavailable node/queue 503, timeout 504, malformed input 400/422, rejected
transfer 422 and oversized body 413. Framework extraction errors may be plain text;
application errors use `{"error":"message"}`. A timed-out POST can still commit to
the mempool: query its locally computed ID before retrying. Reads use `no-store`.
CORS allows only configured exact origins, GET/POST and Content-Type. Requests with
other Origin headers are rejected; non-browser clients need no Origin header.

This is a localhost development API, without authentication, TLS or a total TCP
connection cap. Request limits do not protect against idle socket floods or an
untrusted local process. Public routes expose no mining controls, shutdown or private keys. No
fabricated hashrate or global miner count is reported. Public serving needs a
separate deployment and access-control design.

Rust embedding explicitly starts `api::start(handle, api_config, &genesis)` and
owns its returned `Server`; `rubik_node::start` starts only the actor/P2P. Call
`Server::shutdown` for a bounded graceful drain. The CLI manages both lifetimes.

## Configurable local process and actor

`rubik-node init-demo <config.json>` creates a public test config without overwriting.
`rubik-node run <config.json> [signed-transfer.json ...]` starts the local node.
[Configuration, command limits and shutdown semantics](node.md).

`rubik_node::start(config)` runs inside a Tokio runtime and returns a Handle and
join task. Handle provides bounded `submit`, `import`, `status`, `shutdown` calls.
Status has actual tip, height, chainwork and pending counts. These are Rust-local
interfaces used by the HTTP adapter. `rubik_core::mempool::Mempool` validates/reserves
pending transfers, selects executable fee-prioritized transfers, and reconciles
against the canonical state after reorg.

## P2P milestone

`init-testnet <new-directory>` generates three localhost configs and a signed
fixture transfer. Optional `network` enables libp2p; `run_for_ms` bounds process
lifetime. `Handle::account(address)` reads the canonical account and
`set_mining(bool)` pauses/resumes mining without closing network connections.
Status adds state_root, verified peer count, listen_addresses, ephemeral peer_id
and rejected_messages. [P2P protocol and limits](network.md).

## Local mining operator API

`GET /v1/mining` and `POST /v1/mining` are disabled unless the node process has
`RUBIK_MINING_CONTROL_TOKEN` (64 hexadecimal characters). Both require a Bearer
capability; do not send this secret to a browser. See
[operator contract](../MINING_DASHBOARD_API.md#local-operator-extension) for the
bounded settings and response. Updates are atomic actor operations, process-local,
and never change consensus difficulty or emission. Mining stop preserves sync.

Both methods also return a process-local `telemetry` object:

```json
{"attempts":"2500","blocks_found":"3","uptime_ms":"10000","enabled_ms":"5000","average_hps":"500"}
```

All counters are exact decimal strings. `attempts` counts actual CPU nonce hashes,
excluding block verification and imported blocks. `blocks_found` counts locally
solved blocks accepted by this process; it does not decrement after a reorganization
and is not a canonical reward total. `enabled_ms` excludes pauses but includes
scheduling and timestamp waits. `average_hps` is floor(attempts × 1000 / enabled_ms),
or null when enabled time rounds to zero milliseconds. It is a lifetime average,
not instantaneous or network hashrate. On pause all fields except uptime freeze;
all counters reset on restart. No new public monitoring endpoint is introduced.

`backend` is `cpu` or `external`, selected at node startup by `mining_backend`.
External mode keeps built-in hash counters at zero and reports a separate
`external_blocks_accepted` decimal counter. Start/Stop gates external jobs too.
The same protected capability authorizes the [worker job API](worker-api.md).

## Monetary metadata

`GET /v1/monetary` returns policy, native asset, decimals, max_supply, minted,
next_subsidy, halving_interval, maturity and locked rewards for RubikCoin genesis.
Amounts/heights are exact decimal strings; `decimals` is a small JSON integer.
Legacy mode reports `legacy_fees_only`, null asset/decimals and zero next subsidy.
Both responses include tip and tip_height. Account reads additionally return
`locked_rewards` as an atomic-unit string; `balance` remains spendable confirmed
funds. Rewards are implicit block state transitions, not signed transfers.
See [RubikCoin policy](rubikcoin.md).

## Timed testnet status

Opt-in timed genesis adds `difficulty_policy`, `next_target`, `next_work`,
`last_timestamp`, `initial_difficulty_bits`, and `target_block_seconds` to status.
For `epoch_60_v1`, `difficulty_bits` is retained as the initial setting only;
`next_target` and `next_work` describe the next block. Timed blocks additionally
return timestamp as a Unix-second decimal string. See [timing.md](timing.md).
