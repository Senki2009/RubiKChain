# Architecture proposal and roadmap

## Minimum viable network

The target demonstration is three independently persisted Rust nodes, with two
registered validators and one observer. A CLI wallet signs a transfer, submits it
to one node, and the transaction propagates and enters a valid block. All nodes
converge on its state root. Stop an observer, continue production, restart it,
and show validated catch-up. The explorer displays these actual blocks, balances,
validators, and peer observations. Docker Compose must reproduce this flow.
This is the acceptance target, not functionality already delivered.

```mermaid
flowchart LR
  Wallet[Wallet CLI] --> API[Axum API]
  Explorer[Next.js explorer] --> API
  API --> Queue[Bounded node command queue]
  P2P[libp2p peers] --> Queue
  Queue --> Node[Single ledger writer]
  Node --> Pool[Mempool]
  Node --> Consensus[PoS scheduling and fork choice]
  Node --> Core[Pure protocol core]
  Node --> Store[redb atomic storage]
  Core --> Crypto[Ed25519 and SHA-256]
```

Only Core, Crypto, Store, and a local CLI demonstration currently exist. Future
modules are introduced when their behavior and tests are implemented; there are
no empty service stubs masquerading as running components.

## Boundaries and decisions

* `aether-core`: synchronous deterministic primitives, signing, validation,
  Merkle roots, account execution, genesis, blocks, and bounded JSON parsing.
* `aether-storage`: owns its ledger, verifies append operations, commits blocks
  and tip atomically, replays on startup. Immutable ledger access prevents callers
  mutating the store's in-memory state behind the database.
* `aether-node`: currently the local demo; later owns Tokio lifecycle, command
  queue, API, mempool, consensus, and network adapters.
* Separate network and consensus crates when those milestones begin. Networking
  can suggest data, but never bypasses core validation. Explorer uses public API
  types and cannot read signing keys.

redb 2.6 is a pure Rust embedded database selected instead of RocksDB to avoid a
C++/libclang build dependency for the initial portable milestone. Copy-on-write
transactions allow blocks and tip to become visible atomically. Full replay on
startup is intentionally simple but O(history); snapshots require independent
root verification and schema/version migration rules before introduction.

Use the established ed25519-dalek 2.2 API with `verify_strict`, SHA-256 via sha2
0.10, and serde JSON solely at boundaries. Workspace Cargo.lock fixes resolved
dependencies. These are deliberate compatible version lines, not claims to use
every latest major release. See [dalek verification documentation](https://docs.rs/ed25519-dalek/2.2.0/ed25519_dalek/struct.VerifyingKey.html#method.verify_strict)
and [redb transaction documentation](https://docs.rs/redb/2.6.4/redb/struct.Database.html).

Execution clones state to make rollback explicit. This is expensive (O(accounts)
per transaction) but easy to audit. Replace with a checked write-set only after
equivalence tests and benchmarks. Whole-block signature validation and commitments
are separate from state execution. Local callers are trusted to respect memory
budgets; network entry points will enforce byte limits before allocation.

## Educational PoS proposal (not implemented)

Registration locks stake, effective at the next epoch boundary. Validator public
keys and stakes are snapshotted in canonical key order. A fixed epoch seed and
slot number map to a point in cumulative stake using integer arithmetic; selection
uses rejection sampling to avoid modulo bias. A seed derived from public chain
history is predictable and potentially grindable: this is explicitly not secure
randomness. The seed construction must be fixed in v1 before code begins.

Production: one scheduled validator may sign a block for a slot; missed slots
are skipped. Persist the slot/header signing decision before releasing signatures
to prevent restart-induced double signing. Slot validity needs genesis time,
duration, permitted skew, and tested clock assumptions.

Fork choice: proposed greatest valid height with lexicographically smallest tip
hash on ties, within a bounded retained branch window. Ancestors and post-state
must be validated, and mempool transactions reinserted/revalidated on reorg. This
rule offers deterministic local ordering, not security against private forks or
long-range attacks. A rule for branches older than retention is still required.

Finality: none in this scheme. Confirmations are reversible. Equivocation evidence
is two valid distinct headers signed by the same validator for the same slot.
Track evidence and validator status; do not claim economic deterrence without
tested slashing and withdrawal rules. Upgrade path: specify and test a BFT voting
protocol with quorum certificates, locked votes, epoch transitions and recovery;
then independently review it before making fault-tolerance claims.

## Networking proposal (not implemented)

Tokio + libp2p Noise/Yamux; configured bootstrap peers and optional LAN mDNS;
Gossipsub announces transactions/blocks; request-response fetches bounded block
batches. Handshake binds protocol version, chain ID, genesis ID and tip. All
payloads enter core validation; never trust reported height or state roots.

Initial budgets to validate experimentally: 1 MiB frame, 1024 pending commands,
10,000 mempool entries with a total byte budget, 128 blocks per sync request,
10-second request timeout, per-peer token buckets and temporary backoff. Stream
batches so the aggregate response also has an enforced byte cap. Deduplicate
by ID, cap peer and in-flight request counts, and isolate malformed senders.
Reconnect with backoff, compare ancestors, and replay validated missing blocks.

## Incremental acceptance gates

| Phase | Deliverable | Gate | Current status |
|---|---|---|---|
| 1 Architecture | Specification, risks, workspace | Workspace builds | Implemented; see testing.md |
| 2 Core, milestone 1 | Signed transfers, execution, blocks, persistence, demo | Adversarial, property, restart tests | Milestone implemented; secure wallet lifecycle remains |
| 3 Consensus | Registration, stake snapshots, proposals, fork choice, evidence | Deterministic selection; equivocation, reorg and restart tests | Planned |
| 4 Network | Mempool, gossip, discovery, sync, abuse controls | Three-process propagation, partition/rejoin, malformed-peer tests | Planned |
| 5 API/explorer | Axum REST + Next.js/TS/Tailwind/Recharts | Real-data end-to-end flows, empty/offline/error states | Planned |
| 6 Deployment | Compose testnet, CI expansion, fuzzing, benchmarks | Clean-machine demonstration and failure recovery | Partial: core CI only |

## Principal unresolved risks

PoS randomness, censorship, long-range forks and lack of finality; anti-double-sign
durability; bounded reorganization and state rollback; mempool nonce dependencies
and eviction; resource exhaustion and disk growth; signing-key generation and
encrypted storage; API submission rate limits; schema migrations; platform
differences and power-loss fault injection. These are prerequisites for later
milestones, not properties established by core unit tests.
