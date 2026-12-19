# RubiKChain — project brief

**An experimental Layer-1 blockchain in Rust, with a local explorer, mining
dashboard and wallet workflow.**

## Engineering question

How can independently running nodes recover the same balances, mining rewards
and transaction history after competing branches, interrupted connections and
process restarts?

RubiKChain implements the ledger, block format and Proof-of-Work rules directly.
Its tests examine consistency across consensus, storage, peer exchange and the
website that presents the result. It is an educational testnet; test coins have
no promised monetary value.

## Implementation

The Rust core verifies SHA-256 Proof-of-Work and Ed25519 transfers. It uses an
account model with nonces, fees and checked integer arithmetic. Fork choice selects
the greatest accumulated work, with deterministic tie breaking. Reorganization
replaces balances, pending rewards and transaction indexes with the winning
branch's state.

Nodes exchange bounded batches over libp2p TCP/Noise/Yamux. A redb arrival log
persists validated branches, and restart replays history instead of trusting a
saved account snapshot. An optional RubikCoin policy defines a 42-million cap,
halvings, eight decimal places and 100-block reward maturity. A separate optional
timing policy adjusts difficulty every 60 blocks. The standard website demo uses
fixed difficulty.

The Next.js website connects to real local node APIs: RubikScan shows blocks and
transfers, the mining page controls one miner, and the wallet prepares a transfer
for offline CLI signing before explicit browser review and submission. Private
keys stay outside the browser. Rust, TypeScript and JavaScript are used for
implementation and independent test tooling.

## Demonstration and evidence

The [3–4 minute demonstration](demo.md) follows a block reward through maturity,
a signed transfer from pending to confirmed, and recovery of the same state after
restart. [Architecture](architecture.md) explains the component boundaries;
[dated tests](testing.md) and [soak reports](network-soak.md) record what was
actually observed, including failed and interrupted attempts.

On 16 December 2026 the production website build, 32 website unit tests, a real
node/website integration check and a desktop/mobile browser transfer scenario
passed locally. The [screenshots](screenshots/README.md) show a real isolated test
node and public fixture account. Separate network tests exercise branch recovery,
clock changes, peer reconnection and reward rollback. These are bounded tests,
not proof against all adversarial conditions.

A thirty-minute local Windows run on the same date used three node processes,
two miners and 139 signed transfers. Independent replay matched the final chain
at height 542, and all databases reopened with identical state and transaction
lookups. The [raw report](evidence/network-soak-2026-12-16.json) records revision,
binary/harness hashes, confirmation draining and resource samples. This is a
bounded correctness/endurance observation, not a throughput benchmark.

## Tradeoffs and next work

Keeping a full ledger snapshot for every accepted block simplifies fork validation
and rollback but increases memory with history and account count. A bounded
reconstruction/cache design is the next storage problem; it must preserve valid
deep reorganizations and historical queries. Multi-hour runs, separate-machine
testing and independent review remain necessary before a public network. The
explorer currently trusts one node and does not independently prove inclusion.

## Applicant contribution

Before submitting, add your own account of the decisions you made, code you can
explain and bugs you investigated, with links to concrete changes. Describe AI
assistance according to the application's requirements. This technical brief
does not assign individual authorship or claim an independent audit.
