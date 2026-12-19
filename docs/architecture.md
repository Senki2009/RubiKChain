# RubiKChain architecture

RubiKChain is an experimental account-based Layer-1 implemented in Rust. The
local stack includes a PoW node, persistent storage, peer synchronization, an
encrypted CLI wallet and a Next.js website. This describes implemented boundaries;
it does not imply a public-network launch or independent security audit.

## Components and trust boundaries

```mermaid
flowchart LR
  Browser[RubikScan / mining / wallet] --> Web[Next.js server adapters]
  Web --> API[Loopback HTTP API]
  Wallet[Encrypted CLI wallet] --> Signed[Signed public transaction file]
  Signed --> Browser
  API --> Actor[Node actor / mempool]
  Peers[Other nodes over TCP / Noise / Yamux] <--> Actor
  CPU[Bounded CPU miner] --> Actor
  Worker[External CPU / experimental CUDA worker] --> Jobs[Protected job API]
  Jobs --> Actor
  Actor --> Core[Block / PoW / transaction validation]
  Core --> Branches[Validated branch states]
  Branches --> Choice[Maximum accumulated work / smallest tip hash]
  Choice --> Canonical[Canonical accounts / rewards / indexes]
  Core --> Store[redb arrival log + atomic tip]
  Store --> Replay[Validation and replay on restart]
  Replay --> Branches
```

| Component | Responsibility |
| --- | --- |
| `rubik-core` | Canonical encodings, SHA-256 commitments and PoW, Ed25519 verification, account execution, monetary/timing rules and fork choice |
| `rubik-storage` | Branch graph and redb database; valid blocks enter an arrival log, with the canonical tip updated in the same database transaction |
| `rubik-node` | Tokio actor, bounded mempool, mining lifecycle, HTTP API, peer synchronization and configuration |
| `rubik-wallet` | OS-random Ed25519 keys, encrypted key files, offline signing and explicit submission |
| `explorer/` | RubikScan reads, one local miner's controls and a wallet preparation/review/submission flow |
| `scripts/` | Reference workers and isolated integration checks, including independent block/state replay in the soak harness |

The browser watches a **public address**; this is not proof of ownership. Transfer
requests are signed by the CLI outside the browser, then a signed public JSON is
reviewed and explicitly submitted. Private keys and passwords are not sent to the
website or node. The explorer trusts the connected node's observations; it does
not independently prove canonical inclusion. See [wallet boundaries](wallet.md).

Mining writes require a server-side capability, and website controls check local
Host/Origin. Wallet submission has its own local origin checks. These are local
operator tools, not a public authenticated control service. Node HTTP binds only
loopback. The optional phone gateway exposes an allowlist of reads on a trusted
LAN; it does not expose mining or transfer writes. See [API](api.md) and
[website setup](../explorer/README.md).

## Consensus and economic policies

Every block uses a single SHA-256 header hash. Ed25519 establishes transaction
ownership, not consensus voting. Established `sha2` and `ed25519-dalek` libraries
provide the primitives. Integer target/work accounting and checked balance
arithmetic avoid floating-point consensus decisions.

Genesis commits to the network's selected policies. These choices are separate:

| Dimension | Legacy/default mode | Opt-in mode |
| --- | --- | --- |
| Difficulty | Fixed genesis difficulty | `epoch_60_v1`: timestamps, bounded retarget every 60 blocks, 60-second target spacing |
| Supply | Genesis allocations and transaction fees only | `rubik_coin_v1`: no premine, 10-coin initial subsidy, halvings every 2,100,000 blocks, 100-block reward maturity, 42-million cap |

Timed rules and RubikCoin issuance can be combined in a **new** genesis/database.
The `local:coin` website preset uses RubikCoin with **fixed difficulty**. The older
three-node `local` preset uses fixed difficulty and fees only. Existing databases
are not migrated between these modes. Exact rules, rounding and encodings are in
[protocol](protocol.md), [RubikCoin](rubikcoin.md) and [timing](timing.md).

Fork choice selects the greatest accumulated work, then the smallest tip hash on
a tie. It does not select height alone and provides no irreversible finality.
Reorganizations replace account state, nonces, locked rewards and timing context
with the winning branch's state; the mempool is reconciled and mining work reset.

## Execution and persistence

Full validated `Ledger` snapshots per accepted block make parent-state validation
and rollback straightforward. They also retain historical and side-branch states
in memory, with an O(blocks × accounts) worst-case cost. Transaction execution
also clones state. There is no snapshot eviction in this path.

Opening a database replays its arrival log and revalidates blocks to reconstruct
branches and canonical indexes. The stored tip is checked against the reconstructed
result. This favors inspectable recovery over fast startup. The mempool is volatile;
it is not restored from the database. `Cargo.lock` pins dependency resolution.

Tokio schedules network polling, bounded commands and mining chunks. Synchronous
selection, validation and database work can still delay commands; there is no
latency guarantee. Missed mining ticks are skipped. Resource observations and the
limitations of RSS measurements are documented in [network soak](network-soak.md).

A future bounded cache/checkpoint design must preserve valid deep reorganizations,
historical queries and restart behavior. Dropping old branch states without a
reconstruction path would change what blocks the node can validate.

## Peer synchronization and workers

libp2p TCP/Noise/Yamux carries bounded request/response exchanges. Configured
bootstrap peers and optional LAN mDNS provide discovery. Requests bind genesis
and a block locator; responses import contiguous verified blocks against their
parent state. A per-peer cursor permits side-branch catch-up beyond one batch.
Persistent transport identity survives node restart. See [wire limits and peer
protections](network.md).

The external-worker API issues bounded jobs and checks submitted PoW through the
node's validation path. Stop, target/tip changes and expiry can invalidate jobs.
The reference CPU client and experimental Windows/NVIDIA CUDA client are available;
pool shares, durable pool accounting and payouts are not implemented. Local worker
telemetry is not a network hashrate or canonical reward total. See [worker API](worker-api.md).

## Evidence and remaining work

| Area | Existing checks | Remaining limit |
| --- | --- | --- |
| Ledger/storage | Signatures, exact arithmetic, reorg rollback, corrupt-data rejection and restart replay | Power-loss fault injection and independent review |
| Network/timing | Local TCP/Noise synchronization, partition recovery, competing retargets, clock changes and repeated payments | Separate-host/WAN operation and broader hostile conditions |
| Endurance | Multi-process, multi-epoch runs with signed payments, replay and sampled resources | Multi-hour runs and bounded historical-state memory |
| Website/wallet | Real-node API checks, browser transfer lifecycle, exact amounts, error states and accessibility checks | Independent inclusion verification and wider manual/platform testing |
| Delivery | Rust Windows/Linux and website CI definitions; local launchers | Reproducible service deployment, monitoring and recovery drills for a public testnet |

See [dated test results](testing.md), [demonstration guide](demo.md) and
[mining roadmap](mining-roadmap.md). A configured CI job is not evidence that its
latest remote run passed; recorded local results have their own scope.

Low-work test chains can be cheaply rewritten. The bounded retarget does not
guarantee stable intervals or resistance to adversarial timestamps. Public fixture
keys are not private wallets. GPU portability/performance, sustained fuzzing,
public-network operations and independent security review remain open. Mainnet,
PoS/hybrid voting and mining pools are outside the current demonstration scope.
