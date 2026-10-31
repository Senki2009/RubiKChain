# AetherChain

[Документация на русском](README.ru.md)

An original educational Layer-1 blockchain project in Rust, built incrementally
from deterministic ledger rules. Experimental; unsuitable for real-value assets.

**Current milestone:** a working local ledger with Ed25519-signed transfers,
SHA-256 hashes, Merkle commitments, balances, fees, nonces, atomic execution,
signed authority blocks, durable embedded storage, and verified restart replay.
This is not yet a multi-node blockchain or Proof-of-Stake network.

## Run the first milestone

Install stable Rust and a platform linker (Windows: MSVC Build Tools, or a
compatible MinGW-w64 toolchain for the Rust GNU target).

```sh
cargo test --workspace --locked
cargo run --locked -p aether-node -- demo local.redb
cargo run --locked -p aether-node -- demo local.redb
```

The first run creates genesis and commits one transfer of 100 units with a
1-unit fee. The second run replays the persisted block, uses the next nonce,
and commits height 2. Expected balances after the second run: Alice 999798,
Bob 200, authority 2. A new database starts over; an existing one continues.
The deterministic demonstration keys are public test fixtures and must never
hold anything of value. No private keys are printed or persisted by the demo.

On the Windows development machine where this project was created, a local
ignored compiler installation is available; use `scripts/check.ps1` to configure
the process PATH and run formatting, lint and test checks.

To run the demo from a fresh PowerShell on that machine:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$PWD\tools\winlibs\mingw64\bin;$env:PATH"
cargo run --locked -p aether-node -- demo local.redb
```

Verified locally: formatting, strict Clippy, all 18 tests, and two separate demo
runs advancing the persisted chain to height 2. See [test evidence](docs/testing.md).

## Repository

| Path | Responsibility |
|---|---|
| `crates/core` | Pure protocol rules and bounded parsers |
| `crates/storage` | Atomic redb persistence and verified history replay |
| `crates/node` | Reproducible local CLI demonstration |
| `docs/protocol.md` | Exact v0 bytes, hashes, transitions and invariants |
| `docs/architecture.md` | Architecture diagram, minimum network and roadmap |
| `docs/testing.md` | Executed checks, limitations and benchmark methodology |
| `docs/api.md` | Current library/CLI interface and planned HTTP contract |
| `docs/journal.md` | Decisions, progress and unresolved work |

## Implemented versus planned

Implemented: cryptographic signing and strict verification, deterministic
serialization for commitments, account execution with checked arithmetic,
replay protection, signed blocks, limits on parser input, genesis binding,
persistence and a repeatable local demonstration.

Planned: secure wallet key management, mempool, validator registration and PoS,
fork choice and equivocation handling, libp2p networking and synchronization,
Axum API, real-data Next.js explorer, structured service logs/metrics, Docker
Compose testnet, sustained fuzz campaigns, and performance measurements.

See [architecture and acceptance gates](docs/architecture.md) and
[security assumptions](SECURITY.md). No throughput, adoption, economic security,
BFT, or finality claims are made. MIT licensed.
