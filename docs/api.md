# Interfaces

## Implemented CLI

`aether-node demo <database.redb>` opens or creates the local test chain, validates
stored history, signs one transfer with public fixture keys, commits it, and
prints height, block hash and balances. It exits nonzero on any error, including
wrong genesis, database lock, invalid stored block, or insufficient balance.
The demo is finite: Alice eventually exhausts the initial allocation.

## Implemented Rust library

* `Genesis::ledger()` validates allocations and initializes a deterministic tip.
* `Transaction::sign()` and `Transaction::verify()` sign and verify transfers.
* `State::execute()` validates and atomically executes one transfer.
* `Block::propose()` computes commitments and signs a local authority block.
* `Ledger::apply()` validates and atomically applies a tip extension.
* `wire::transaction()` / `wire::block()` enforce bounded JSON decoding; callers
  must still perform semantic validation before trusting the results.
* `ChainStore::open()` replays and verifies persisted history against genesis.
* `ChainStore::append()` validates and atomically persists a block.
* `ChainStore::block()` reads an indexed block; `ledger()` exposes immutable state.

Generate code documentation with `cargo doc --workspace --no-deps`.

## Proposed HTTP API — not available yet

Axum REST JSON is sufficient for the requested REST/JSON-RPC option. Proposed
routes: `GET /v1/status`, `/v1/blocks?cursor=...`, `/v1/blocks/{height-or-hash}`,
`/v1/transactions/{hash}`, `/v1/accounts/{address}`, `/v1/validators`, and
`POST /v1/transactions`. Define versioned DTOs with hex identifiers and decimal
string amounts to avoid JavaScript integer precision loss. Bound request sizes,
pagination, rate limits and CORS origins; submission is not confirmation.

Expose only observed network statistics. Peer count is local, not a global
network estimate. Explorer charts must derive from actual blocks; empty or
disconnected views must explicitly say so. No API or explorer mock data is
presented as a live chain in this milestone.
