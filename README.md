# RubiKChain

[Website](https://rubikchain.tech/) · [Explore blocks](https://rubikchain.tech/explorer) · [Transactions](https://rubikchain.tech/explorer/transactions) · [Mining dashboard](https://rubikchain.tech/mining) · [Wallet](https://rubikchain.tech/wallet)

**A Rust Layer-1 blockchain with SHA-256 Proof-of-Work, a native RubikCoin testnet policy, and local operator tools.**

[![Rust CI](https://github.com/Senki2009/RubiKChain/actions/workflows/ci.yml/badge.svg)](https://github.com/Senki2009/RubiKChain/actions/workflows/ci.yml)
[![Explorer CI](https://github.com/Senki2009/RubiKChain/actions/workflows/explorer.yml/badge.svg)](https://github.com/Senki2009/RubiKChain/actions/workflows/explorer.yml)

[Русский](README.ru.md) · [Project brief](docs/project-brief.md) · [Demo](#demonstrating-the-project) · [Quick start](#quick-start) · [Architecture](docs/architecture.md) · [Test evidence](docs/testing.md)

> **Experimental testnet software.** This is an educational implementation, not a launched mainnet or an audited system for real-value assets. Local fixtures use publicly known keys and test balances.

## Start here

Open [block 1](https://rubikchain.tech/explorer/block/1) to inspect its proof of work, then compare it with the [latest blocks](https://rubikchain.tech/explorer). The website reads one running test node. Public writes and peer connections are disabled. Empty blocks are expected when no test transfers are submitted.

RubiKChain explores how nodes recover the same balances and transaction history
after competing branches, interrupted connections and restarts. The repository
contains the Rust ledger and node, a Next.js interface, and the tools used to
exercise them together.

| Explore | What you will find |
| --- | --- |
| [Project brief](docs/project-brief.md) | Engineering question, implementation choices and current limits |
| [Recorded demonstration](docs/video-demo.md) | A verified **2:36 English walkthrough with narration**: mining, a transfer and restart; MP4 currently distributed separately |
| [Architecture](docs/architecture.md) | Consensus, storage, networking and website boundaries |
| [Testing and evidence](docs/testing.md) | Dated results, reproducible commands and observed failures |
| [Website deployment](docs/web-launch.md) | Public read-only website, data sources and operating limits |

## What works today

| Component | Implemented |
| --- | --- |
| Consensus | Bounded CPU mining, exact PoW targets, cumulative-work fork choice, deterministic ties and reorganization |
| Transactions | Ed25519 signatures, nonces, fees, checked integer arithmetic and atomic execution |
| State & storage | Merkle commitments, redb branch persistence and verified replay after restart |
| Network | libp2p TCP/Noise/Yamux, bounded block synchronization, peer recovery and persistent peer identity |
| RubikCoin | Optional genesis policy with subsidy, halvings, maturity and a supply cap |
| RubikScan | Live blocks, transactions, accounts, search, paginated transfer history and mempool inspection |
| Mining panel | Start/stop one local miner, CPU presets and measurements, local CPU/CUDA worker activity and errors |
| External worker | Bounded authenticated jobs, CPU reference client, 4/8-process concurrency and restart checks |
| Web wallet | Live spendable/locked balances, transfer history and local signing flow |
| CLI wallet | Encrypted key files, offline signing, submission and balance queries |

Default networks use fixed difficulty. A separate [timed genesis](docs/timing.md) enables timestamps and a bounded 60-block retarget toward a 60-second target. An [experimental Windows/NVIDIA GPU worker](docs/cuda-prototype.md) is available for local testing; pools are not implemented. PoS and hybrid voting are outside the current roadmap.

## Quick start

For a public read-only website, use the [deployment guide](docs/web-launch.md).
Operator actions require explicit local mode; see the [publication review](docs/publication-review.md).

Requirements: stable Rust with a platform linker; Node.js **22.18+** and npm for the website. Windows supports MSVC Build Tools or a compatible MinGW-w64 toolchain.

### RubikCoin: node, mining panel and wallet

```sh
cd explorer
npm ci
npm run local:coin
```

This builds the node, CLI wallet and website and starts one loopback RubikCoin
node. Open [mining](http://localhost:3000/mining) to start mining;
[RubikScan](http://localhost:3000/explorer) and the [wallet](http://localhost:3000/wallet)
read the same chain. Mining starts paused on every launch. The console prints the
public fixture address to watch in the wallet; it is not a private wallet.
On Windows, run `./scripts/setup-local-wallet.ps1` from the repository root while
the stack is stopped to replace the reward address with your own encrypted test
wallet. The launcher then reads that persisted address. [Storage and backup →](docs/wallet.md)
Rewards unlock after 100 blocks. This preset uses fixed difficulty, not timed consensus.

Ports `3000`, `41021` and `42021` must be free. Ctrl+C stops the stack and preserves
`target/rubikcoin-local/`. Existing legacy data is not migrated or overwritten.
Use `npm run test:coin` for an isolated build/start/mine/stop/restart check.

Use `npm run local:coin -- --external` for the separate reference CPU worker,
controlled by the same Start/Stop buttons. On supported Windows/NVIDIA hardware,
`npm run local:coin -- --gpu` starts the experimental GPU worker with the same
panel; see [CUDA setup and limits](docs/cuda-prototype.md).
[Job protocol and checks →](docs/worker-api.md)

<details>
<summary>Alternative: website and three legacy local nodes</summary>

### Website and three legacy local nodes

From the repository root:

```sh
cd explorer
npm ci
npm run local
```

The launcher builds the node and website, starts three loopback nodes, and checks the live API.

| Page | Purpose |
| --- | --- |
| [RubikScan](http://localhost:3000/explorer) | Blocks, transfers, addresses and mempool |
| [Mining](http://localhost:3000/mining) | Observe the network and control node 2 |

Ports `3000`, `41001–41003` and `42001–42003` must be free. Ctrl+C stops the stack; data remains in `target/rubikscan-local/`. Controls use a temporary server-side secret and are intended only for a loopback-bound application. CPU settings last until node restart. [Website and operator instructions →](explorer/README.md)

**This launcher uses the legacy fees-only fixture network.** It does not activate RubikCoin issuance or migrate existing balances.

</details>

<details>
<summary>Alternative: start a RubikCoin node without the website</summary>

### RubikCoin testnet node

Use a **new output directory** from the repository root:

```sh
cargo run --locked -p rubik-node -- init-node examples/rubikcoin-testnet.json target/rubikcoin-testnet
cargo run --locked -p rubik-node -- check-config target/rubikcoin-testnet/node.json
cargo run --locked -p rubik-node -- run target/rubikcoin-testnet/node.json
```

The example mines with a public test identity, uses chain ID `2026110301`, and binds P2P/API to loopback ports `41021`/`42021`. Issuance is available at `GET http://127.0.0.1:42021/v1/monetary`. Ctrl+C stops the node. This is a separate chain, not the three-node launcher above.

[Exact policy, configuration and compatibility →](docs/rubikcoin.md)

</details>

## RubikCoin

RubikCoin is the native coin under the opt-in `rubik_coin_v1` genesis policy. Amounts are integer atomic units throughout consensus.

| Parameter | Rule |
| --- | --- |
| Supply cap | **42,000,000 RubikCoin** |
| Precision | 8 decimals; 100,000,000 atomic units per coin |
| Premine | None; genesis allocations must be empty |
| Initial block reward | **10 RubikCoin + transaction fees** |
| Halving | Every **2,100,000 blocks** |
| Maturity | Subsidy and fees unlock **100 blocks later** |
| Scheduled total | **41,999,999.727 RubikCoin**, after integer rounding |
| Block target | 60 seconds with opt-in timed genesis; default remains fixed difficulty |

Rewards, locked balances and issued supply are committed in block state and restored together during reorganizations. Legacy genesis configurations remain fees-only. Existing databases are not converted; incompatible genesis is rejected. Test balances will not carry into a future public network.

## Validate locally

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

Website checks, from `explorer/`:

```sh
npm test
npm run build
npm run test:live -- --skip-build
```

The live check requires a built Rust node (`cargo build --locked -p rubik-node` from the repository root) and free local ports. See [testing](docs/testing.md) and [website checks](explorer/README.md) for full setup. On the original Windows workstation, `scripts/check.ps1` also configures the ignored local linker path.

## Demonstrating the project

The [Russian demonstration guide](docs/demo.md) provides a reproducible preflight,
a 3–4 minute walkthrough and troubleshooting: mine a block, observe locked and
matured rewards, sign outside the browser, confirm a transfer and reopen the same
database. It distinguishes public test fixtures from a private encrypted wallet.
Pair the demo with the [project brief](docs/project-brief.md), [architecture](docs/architecture.md) and
[dated test evidence](docs/testing.md); public-network readiness remains separate.
The [Russian defense guide](docs/defense-guide.ru.md) covers ten technical
questions with implementation references and limits.
The [recording guide](docs/video-demo.md) reproduces a real-node walkthrough with
an explicitly disclosed public fixture signer. The English edition includes
narration, English UI and captions, and smooth scene transitions. Its verified
156.6-second MP4 is distributed separately; the
[delivery receipt](docs/evidence/demo-video-voiced-en-2026-12-20.json) and
[narration script](docs/demo-narration.en.md) are included here.

On 16 December 2026, a local three-node, thirty-minute run confirmed 139 transfers
and reopened every database at height 542 with matching state. The
[measured results and raw report](docs/network-soak.md#completed-thirty-minute-run--2026-12-16)
include limits and resource observations.

![English RubickWallet connected to a real local test node](docs/screenshots/wallet-live-desktop-en.jpg)

English UI captured on 2026-12-20 from a reopened local demo database at height 202:
confirmed test transfer and locked mining rewards. Public fixture account; no
real-value funds. [Mobile review screen (Russian)](docs/screenshots/wallet-send-mobile.png).

## Roadmap

These are planned engineering stages, not a release-date commitment.

1. **Validate timed consensus.** The opt-in implementation is available; expand adversarial clock/retarget simulations and multi-node partition tests before treating it as a public-network policy.
2. **Worker endurance and memory.** Existing checks cover 4/8-worker concurrency, expiry, duplicates, restart, repeated partitions with payments, and real-time mining across several retarget epochs. [Dated soak results](docs/network-soak.md) distinguish passed, failed and interrupted runs and report resources by process generation. Next: multi-hour runs, bounded historical-state reconstruction, combined failures and separate-machine tests.
3. **Operator verification.** Exercise restart, pause/resume, recovery and read-only phone access; keep local controls private. CPU measurements reset on restart and are not network hashrate or canonical reward totals.
4. **GPU proof of concept.** A Windows/NVIDIA prototype matches CPU vectors and submitted blocks to isolated nodes. Next: broaden hardware testing, reduce overhead and measure performance.
5. **Pool testnet.** Add share validation, duplicate/stale work handling, durable accounting and an explicit payout policy.
6. **Public testnet and release readiness.** Reproducible deployment, operational monitoring, network hardening, recovery drills, sustained fuzzing and independent review before a fresh mainnet genesis.

[Mining design and dependencies →](docs/mining-roadmap.md) · [Testnet operations →](docs/testnet-operations.md)

## Repository map

| Path | Main languages | Responsibility |
| --- | --- | --- |
| `crates/core` | Rust | Deterministic execution, PoW, monetary policy and fork choice |
| `crates/storage` | Rust | Persistent branch log and replay |
| `crates/node` | Rust | Node actor, networking, HTTP API and configuration |
| `crates/wallet` | Rust | Encrypted wallet and CLI |
| `explorer` | TypeScript, CSS; JavaScript tooling | Next.js landing page, RubikScan, mining panel and web wallet |
| `scripts` | JavaScript, PowerShell | Workers, integration tests, soak reports and local setup |
| `gpu/cuda` | CUDA, C# | Experimental GPU kernel and Windows host runner |
| `examples` | JSON | Operator configuration examples |
| `fuzz` | Rust | Parser fuzz targets; sustained campaigns remain planned |

GitHub's language bar measures source bytes, not architectural importance or
project completeness. JavaScript includes the test and operator tooling;
the consensus implementation is Rust. See [how GitHub Linguist counts languages](https://github.com/github-linguist/linguist/blob/main/docs/how-linguist-works.md).

## Documentation

[Protocol](docs/protocol.md) · [RubikCoin policy](docs/rubikcoin.md) · [Architecture](docs/architecture.md) · [Node](docs/node.md) · [Network](docs/network.md) · [API](docs/api.md) · [Wallet](docs/wallet.md) · [Security](SECURITY.md)

Licensed under [MIT](LICENSE).
