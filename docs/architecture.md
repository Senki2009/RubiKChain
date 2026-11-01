# RubiKChain architecture and roadmap

## Current boundaries

```mermaid
flowchart LR
  CLI[Local demo] --> Miner[Bounded SHA-256 miner]
  Miner --> Candidate[Candidate header and transfers]
  Candidate --> Core[PoW and transaction validation]
  Core --> Branches[Validated branch snapshots]
  Branches --> Choice[Maximum work / smallest tip hash]
  Choice --> State[Canonical account state]
  Core --> Store[redb arrival log + atomic tip]
  Store --> Replay[Restart validation and replay]
  Replay --> Branches
```

`rubik-core` contains crypto, transactions, account execution, block formats,
PoW and the branch graph. `rubik-storage` owns the graph and database; only valid
blocks enter the durable arrival log. `rubik-node` is a configurable local Tokio actor and CLI.
No network or frontend stubs are presented as live functionality.

## Decisions

Single SHA-256 header PoW; established sha2 and ed25519-dalek libraries, no custom
cryptographic primitives. Ed25519 remains for transaction ownership only. Fixed
genesis difficulty avoids introducing untested timestamp/retarget rules. Integer
work accounting is exact. Fees only preserve fixed supply; subsidy economics
would require a separate protocol decision. Deterministic tie breaking is a
local convergence rule, not finality or protection against strategic mining.

Full validated state snapshots per block make fork rollback simple and testable,
but consume O(blocks * accounts) memory. Transaction execution also clones state.
Full history replay is intentionally conservative. Later use write sets,
checkpoints and bounded branch retention only with equivalence and recovery tests.
redb 2.6 avoids C++/libclang dependencies. Its transaction contains both the new
block and canonical tip. Cargo.lock pins the tested dependency resolution.

References for the underlying concepts, not protocol compatibility claims:
[PoW target](https://developer.bitcoin.org/reference/block_chain.html) and
[chainwork](https://bitcoincore.org/en/doc/0.16.2/rpc/blockchain/getblockheader/).
RubiKChain has its own encoding and account model and is not a Bitcoin fork.

## Minimum viable network (next target)

Three independently persisted nodes, at least two mining. Submit a signed transfer
to one node, propagate it, mine a valid block, and observe all nodes converge.
Disconnect an observer, continue mining, reconnect and validate missing ancestors.
Partition miners, create branches, heal and verify common maximum-work state.
Expose only real chain data in the explorer. Reproduce with Docker Compose.

| Stage | Acceptance gate | Status |
|---|---|---|
| Ledger | Signatures, arithmetic, rollback, persistence | Implemented |
| PoW | Work validation, bounded mining, forks, reorg and restart tests | Implemented; see testing.md |
| Mempool/node | Nonce reservations, fee ordering, reorg recovery, lifecycle | Implemented; see node.md |
| Wallet | OS-random Ed25519 keys, encrypted files, offline signing and CLI HTTP submission | Experimental implementation |
| P2P | libp2p bounded pull exchange, reconnect, fork sync, three-process test | Implemented for localhost; see network.md |
| HTTP API | Loopback Axum REST, signed transfers and reorg-aware queries | Implemented |
| Explorer | Next.js node status, block history, account/transaction lookup and offline states | Local implementation |
| Deployment | Docker Compose, CI integration flows, fuzz campaigns and benchmarks | Planned; core CI exists |

## Network implementation

libp2p 0.56, TCP/Noise/Yamux, optional LAN mDNS and configured bootstrap addresses.
Periodic request/response exchanges propagate transactions and canonical block
batches. This deliberately replaces the earlier planned Gossipsub-first design
with a small bounded anti-entropy protocol. Notifications/gossip can be added as
an optimization without changing block validity rules.

The node actor polls its Swarm alongside mining and local commands. Requests bind
genesis and a block locator; responses import contiguous verified blocks against
their parent state. A per-peer cursor supports side-branch catch-up beyond one
batch. Nonces/pool are reconciled and mining candidates reset on canonical change.
See [wire limits, retry policy and peer protections](network.md). Neither a public
network security claim nor an unlimited-resource service is implied.

## Remaining risks and future upgrades

Low work can be cheaply rewritten; no irreversible finality. Empty blocks have
no reward. Predictable local fixture keys are not wallet security. Fixed difficulty
does not stabilize block intervals. Future retargeting requires timestamp rules,
median-time validation, change bounds and manipulation tests. Subsidies need an
explicit supply schedule and overflow rules. PoS/hybrid consensus is out of the
current plan. Power-loss fault injection and independent review remain outstanding.

## Local node milestone

Tokio supplies scheduling, bounded mpsc commands and Ctrl+C. Tracing emits JSON
events to stderr without private keys. Mempool reservations and reorg policy are
detailed in [node.md](node.md). Selection and disk work are synchronous and may
delay commands; no latency guarantee is claimed. Mining alone is sliced into
bounded work chunks, and missed ticks are skipped. The mempool is not persisted.
