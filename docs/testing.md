# Testing and reproducibility

## Executed results вЂ” 2026-10-31

On Windows x86_64, Rust 1.99.1 GNU with the local WinLibs MinGW linker:

* `cargo fmt --all -- --check`: passed.
* `cargo clippy --workspace --all-targets --locked -- -D warnings`: passed.
* `cargo test --workspace --locked`: passed, 26 integration/property tests
  (15 ledger tests, 7 PoW/branch tests and 4 storage tests), zero failures.
* Fuzz target formatting check: passed; fuzz targets were not built or run.
* Two separate `cargo run --locked -p cubik-node -- demo <fresh-cubik-pow-database.redb>`
  invocations: passed, persisted/replayed heights 1 and 2. Final balances were
  Alice 999798, Bob 200, miner 2, conserving the 1,000,000-unit allocation.

The second block hash was
`00ed4c5a25495bd8997550643a78a6eda2ca5f15975e77f0464ca6861dfa6397`.
Second-block nonce: 153; accumulated work: 512 at difficulty 8.
These are local observed results, not remote CI results or network benchmarks.

## Commands

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo run --locked -p cubik-node -- demo cubik-pow.redb
cargo run --locked -p cubik-node -- demo cubik-pow.redb
```

Windows convenience: `./scripts/check.ps1`. Standard installations need stable
Rust plus their platform linker. On this development host the script detects
the ignored local WinLibs MinGW installation under `tools/`.

## Coverage

Protocol integration tests exercise signatures, canonical encoding, chain/nonce
replay protection, positive fees, insufficient funds, balance and nonce overflow,
sender/recipient/miner aliasing, supply conservation, atomic rollback,
PoW checks, all block commitments, Merkle odd/empty cases, genesis ordering
and identity, block count limits, bounded parsing and unknown-field rejection.

Property tests generate transfer amounts/fees to verify conservation or exact
rollback, and arbitrary byte payloads to exercise both bounded parsers. Proptest
uses its default case count; preserve reported failure seeds for regressions.
PoW tests cover exact target/work, easier-target rejection, invalid work, bounded
mining and nonce exhaustion, chainwork overflow, order-independent tie breaking,
winning side-branch extension, unknown parents and invalid branches. A property
test compares target ordering to leading-zero bit counts.
Storage integration tests verify restart and continued production, indexed block
reads, rejection of wrong genesis and repeated blocks, and detection of altered
blocks/tip metadata. Reorg tests verify rollback of recipient balances, canonical
nonce and supply, side-branch persistence, and restart after switching branches.
They do not simulate abrupt power loss.

## Fuzzing

Separate cargo-fuzz targets live in `fuzz/`. On a supported nightly Rust/Linux
environment with cargo-fuzz installed:

```sh
cargo +nightly fuzz run parse_transaction -- -max_total_time=60 -max_len=8192
cargo +nightly fuzz run parse_block -- -max_total_time=60 -max_len=1048577
```

Seed corpora with valid serialized transactions and blocks as well as malformed
JSON. Random-byte parser property tests are useful but are not a substitute for
a coverage-guided campaign. Fuzz targets have not been run on this Windows host.
The GitHub Actions workflow configures Linux and Windows build/lint/test/demo
jobs. The previous v0 commit passed remotely; this v1 change must be checked
against its own workflow run.

## Benchmark methodology (no measurements yet)

Use release builds, a fixed committed input seed, and document CPU, RAM, OS,
Rust version and git revision. Separate signature verification, Merkle building,
transaction execution, durable commit latency, and replay throughput. Vary
account count and transactions per block; report warm-up, sample count, median,
p95 and peak memory. Include disk sync costs and rejected-input workloads.
Later measure propagation latency, catch-up throughput and reorg cost on three
processes with controlled delay/loss; do not call single-process transfer loops
network throughput. No performance numbers are claimed by this repository.

## Outstanding validation

Multi-node propagation, partition recovery, consensus safety/liveness, API and
browser flows, Docker deployment, sustained fuzz campaigns, crash/power-loss
fault injection and benchmarks belong to future milestones.
