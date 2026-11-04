# RubiKChain

[Документация на русском](README.ru.md)

An original educational Layer-1 blockchain project in Rust. **Current protocol:
v1, SHA-256 Proof-of-Work with fixed genesis difficulty.** Experimental and
unsuitable for real-value assets. Supports an experimental multi-node localhost network.

## Implemented

* Ed25519 signed transfers, balances, fees, nonces, checked arithmetic and replay protection.
* Canonical binary hash/signing formats, Merkle commitments and atomic execution.
* Bounded CPU mining, exact target validation and cumulative-work fork choice.
* Deterministic equal-work ties (smaller tip hash), branch validation and state reorganization.
* redb persistence of all accepted branches, atomic tip updates and verified restart replay.
* Bounded nonce-aware mempool, fee ordering and reorg transaction recovery.
* Configurable Tokio node with bounded command queue, chunked mining and graceful shutdown.
* libp2p TCP/Noise/Yamux peer exchange, bounded block sync and reconnect recovery.
* Loopback HTTP API for status, blocks, accounts and signed transfers with reorg-aware lookup.
* Local CLI demos, JSON logs, property/integration tests and Linux/Windows CI configuration.

Miners receive transaction fees only; no subsidy, inflation, timestamps or
retargeting in v1. Transactions are signed; blocks are authorized by work, not by
a designated key. Low test difficulty offers no real economic security or finality.

## Run

Install stable Rust and a platform linker. Windows supports MSVC Build Tools
or a compatible MinGW-w64 compiler with the Rust GNU target.

```sh
cargo test --workspace --locked
cargo run --locked -p rubik-node -- demo rubik-pow.redb
cargo run --locked -p rubik-node -- demo rubik-pow.redb
```

Each run mines a transfer of 100 units with fee 1. After two runs: height 2,
chainwork 512, Alice 999798, Bob 200, miner 2. Mining is capped at 1,000,000
attempts per run and exits with an error on exhaustion. Fixture keys are public
and must never hold real assets. No private keys are printed or stored.

On the original Windows development machine:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$PWD\tools\winlibs\mingw64\bin;$env:PATH"
./scripts/check.ps1
cargo run --locked -p rubik-node -- demo rubik-pow.redb
```

`tools/` contains ignored local toolchains; it is not part of the repository.

## Run the configurable node

```sh
cargo run --locked -p rubik-node -- init-demo node.json
cargo run --locked -p rubik-node -- run node.json
```

The generated config stops after two mined blocks. Set `stop_after_blocks` to
null for continued operation; Ctrl+C shuts down. P2P is opt-in through `network`; HTTP is opt-in through `api`.
See [node configuration and mempool policy](docs/node.md). Mempool is volatile;
confirmed history survives restarts.

## Breaking protocol change

Use a **new database**. Protocol v1 changes genesis, transaction signing domains,
block encoding and consensus. Old signatures and database histories are not
migrated. Opening an old database fails the genesis check rather than resetting
or overwriting it. Demo chain ID is now 2026103102.

## Repository and next milestones

`crates/core`: deterministic ledger, PoW, branch selection and bounded parsers.
`crates/storage`: durable branch log and replay. `crates/node`: configurable local process and actor handle.
`fuzz/`: parser fuzz targets, not yet run in a sustained campaign.

Planned: wallet recovery/password rotation, networking hardening,
Docker Compose testnet and further explorer improvements. PoS and
hybrid voting are not part of the current roadmap.

[Protocol](docs/protocol.md) · [Architecture and roadmap](docs/architecture.md) ·
[Testing](docs/testing.md) · [Interfaces](docs/api.md) ·
[Security](SECURITY.md) · [Journal](docs/journal.md). MIT licensed.

## Three-node network

```sh
cargo run --locked -p rubik-node -- init-testnet testnet
```

Run in three terminals:

```sh
cargo run --locked -p rubik-node -- run testnet/node1.json testnet/transfer.json
cargo run --locked -p rubik-node -- run testnet/node2.json
cargo run --locked -p rubik-node -- run testnet/node3.json
```

[Network tutorial, protocol and limits](docs/network.md). These are real processes
using TCP/Noise streams. Default testnet binds localhost only. On restarting
node 1, omit the already-submitted transfer file.

[HTTP API and signed-transfer example](docs/api.md). Generated testnet API ports: 42001–42003.

## Local explorer

For operator-specific configurations, use `rubik-node init-node <spec.json>
<new-directory>` and `rubik-node check-config <config.json>`.
[Multi-machine testnet preparation](docs/testnet-operations.md) documents genesis
agreement, peer addresses and operational limits. This does not launch a public network.

The Next.js site in `explorer/` now reads real node status, blocks, transactions
and accounts at `/explorer`. [Run it locally](explorer/README.md). Reads are
on-demand, with explicit offline states and exact decimal-string chain values.

## CLI wallet

`cargo run --locked -p rubik-wallet -- create alice.rubik-wallet` creates an
OS-random Ed25519 key in an encrypted file, with hidden terminal password input.
Offline signing, inspect, send, balance and status commands are available.
[Wallet instructions and limitations](docs/wallet.md). Experimental, not audited.

## RubikCoin testnet policy

A new genesis can opt into `rubik_coin_v1`: 42 million cap, 8 decimals, no premine,
10-coin initial subsidy, 2,100,000-block halvings and 100-block reward maturity.
Legacy configurations remain fees-only. See [the consensus specification](docs/rubikcoin.md)
for exact integer rounding, startup commands and remaining mainnet prerequisites.
