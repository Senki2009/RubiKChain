# CubiKChain interfaces

## CLI

`cubik-node demo <database.redb>` creates/opens the v1 test chain, replays all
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

## Planned HTTP/explorer

Axum REST: `/v1/status`, `/v1/blocks`, `/v1/blocks/{height-or-hash}`,
`/v1/transactions/{hash}`, `/v1/accounts/{address}`, `POST /v1/transactions`.
No validator-registration endpoint: current consensus is PoW. Status should expose
observed local peers, tip, chainwork and difficulty. There is no global miner count;
an address receiving fees is not a reliable miner identity. Never fabricate hashrate.

Hex identifiers, decimal-string integer amounts/work, bounded pagination, request
limits and restricted CORS. Transaction submission is not confirmation. Explorer
must handle reorgs, absent data and offline nodes explicitly. None of these HTTP
routes or frontend views is implemented yet.
