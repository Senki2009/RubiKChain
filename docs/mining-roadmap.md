# Mining: implementation and next steps

Each node has one bounded CPU mining loop. The local panel controls one
server-configured node. Workload settings change scheduling, not consensus target.

## Implemented

- Start/stop, CPU presets and bounded manual settings through a protected,
  loopback operator API. Stopping mining keeps synchronization running.
- Actual nonce-hash attempts, average H/s while enabled, locally found blocks,
  enabled time and process uptime. See [API semantics](api.md#local-mining-operator-api).
- Opt-in native RubikCoin issuance: 8 decimals, a 42-million cap, initial subsidy
  of 10 coins, halving every 2.1 million blocks and 100-block maturity for subsidy
  and fees. Integer rounding yields 41,999,999.727 scheduled coins.
- Fixed-difficulty genesis and a separate opt-in timed genesis with a bounded
  60-block retarget toward 60-second spacing. See [timing](timing.md).

Legacy genesis remains fees-only: empty blocks earn zero. New RubikCoin chains
start without genesis allocations. Test balances have no promised market value
and do not carry into a future public network. See [monetary policy](rubikcoin.md).

## Reading CPU measurements

The average divides actual search attempts by time spent enabled, including
scheduling and timestamp waits but excluding pauses. It is neither instantaneous
hashrate nor a CPU utilization percentage. Counters reset on restart. Pausing
freezes every measurement except uptime. Locally found blocks remain counted
after reorganization and must not be used to calculate canonical rewards.
Verification hashes and imported blocks are excluded. Measurements describe only
the selected process, never the whole network or all miners on the computer.

## Implemented: external worker jobs

[Worker v1](worker-api.md) provides exact header bytes, independent CPU vectors,
bounded leases, non-overlapping ranges, tip/Stop invalidation and node validation.
It uses the loopback operator capability. Local checks now cover four/eight worker
processes, lease capacity/expiry, duplicate solutions, Stop races, and explicit
worker restart against the persisted chain. The client reports a computed block
ID when a submission response is lost, without automatic resubmission.
Timed checks now cross an epoch with four real workers and independently verify
target/work arithmetic and restart. Rust HTTP tests cover both retarget directions,
jobs after a shorter/heavier branch wins, and future-parent waits.
The TCP/Noise integration test also checks that receiving a shorter/heavier branch
invalidates an unexpired worker job and its valid proof through HTTP; the next job
uses the winning parent and target. Reward rollback and database replay remain
part of that scenario. Its divergent histories are built before peers connect.
Fixed-difficulty RubikCoin also has a live two-miner partition test: a TCP gate
cuts and restores the connection while both actors remain running. The scenario
checks competing spends, automatic reconnection during mining, convergence,
orphan rollback and database replay. A timed variant starts from a prepared common
prefix at height 119, crosses the next retarget with live isolated miners and
reconnects them while enabled. It independently checks targets/work, competing
spends and actor restart. Sustained partitions remain outstanding.
Future-timestamp coverage now also checks live P2P rejection, retention of the
admissible prefix and automatic catch-up across a retarget once time permits.
The source history is prepared; independent clock manipulation is not simulated.
Per-node unit-test clocks additionally cover forward/backward jumps, CPU candidate
reset and retry, worker timestamp rechecks and monotonic lease expiry. A rollback
during successful CPU hashing no longer stops the node. A live two-actor TCP/Noise
test now independently steps both clocks: future rejection, automatic catch-up at
the exact admission boundary, mining waits and P2P reception during rollback,
recovery, reward equality and replay/restart. Mining pauses during initial catch-up
to avoid an unrelated fork; subsequent rollback phases keep both miners enabled.
Another live scenario now combines independent clock rollbacks, a TCP partition
and opposite retarget directions. A height-76 branch with work 1216 defeats a
height-77 branch with work 1215 after reconnection while both miners stay enabled.
It checks target replacement, orphan reward rollback, resumed mining and replay.
Sustained skew, combined faults across multiple epochs and operation across
separate machines remain outstanding.
A further [partition/transfer scenario](testing.md#partition-recovery-of-a-valid-nonce-sequence)
checks two nonconflicting payments from separate orphan blocks: nonce-ordered
requeue, automatic peer relay, confirmation in the winning branch, and fee
maturity on its miner after two more retarget boundaries. It also checks canonical
transaction indexes after replay/restart, using test clocks and real TCP/Noise.
A [repeated-partition scenario](testing.md#repeated-partitions-with-payments-on-both-branches)
adds three disconnect/reconnect cycles with alternating winners and 18 payments
on both branches. It checks merging an existing pending successor with orphaned
predecessors, automatic relay and exact per-miner fees after maturity and replay.
This is paced correctness coverage; sustained transaction load remains open.
A separate [bounded multi-epoch check](network-soak.md) runs three OS processes
with real timestamps, a late joiner, an observer missing an epoch, source restart
and final replay of all databases. It independently checks header hashes, targets,
work and reward maturity and records sampled memory and database sizes. The
default three-epoch run is a short baseline, not multi-hour endurance validation.
Its four-epoch `--transfers` mode adds a second miner and ten signed payments from
matured rewards, independent full-state replay, fee maturity and transaction-index
checks before and after restart. This is bounded correctness coverage; sustained
load and deterministic multi-epoch failure injection remain separate work.
Its `--minutes 5..60` option (one integer, e.g. `--minutes 10`) continues paced
transfers through a requested observation window, drains the final submission,
replays the resulting chain and summarizes memory/database observations separately
for each process generation. A local thirty-minute observation reached height 549
with 145 transfers, but failed its 180-second final-confirmation deadline. A
separate paused replay verified persisted inclusion and state; it did not provide
the missing third confirmation or change the failed run's outcome. An explicit
`--drain-seconds 30..900` budget is now available for duration runs. A completed
repeat on 2026-12-16 selected 600 seconds: all 139 transfers had three observed
confirmations by height 542, and all three databases passed final replay and
reopening. The [report and measurements](network-soak.md#completed-thirty-minute-run--2026-12-16)
are available for review. Multi-hour and separate-machine validation remain open.
The resource analyzer can restrict comparisons to sampled heights while keeping
process generations separate. Current snapshots remain retained per accepted
block, including side branches: bounded historical-state reconstruction/cache
design remains work, and sampled growth is not a leak verdict or a memory bound.
A separate CUDA prototype has been compared with CPU vectors and tested against
isolated nodes. Longer endurance and broader multi-node clock/partition simulations remain
separate validation work. No pool or public worker service is implied by this API.

## GPU and pools

An experimental [Windows/NVIDIA prototype](cuda-prototype.md) reproduces the
custom header and hash domain and has been checked on one RTX 3050. It has not
been benchmarked or tested on other GPUs. The local launcher can select CUDA at
startup, with Start/Stop in the panel; selection inside the page is not implemented.
During CUDA computation, lease polling aborts the process on observed Stop or
stale work, with deadline and cancellation checks covered by hardware-free tests.
The low-difficulty local fixture is not a useful throughput benchmark.
Existing Bitcoin miners are not automatically compatible.

A pool is also not implemented. It requires share targets distinct from network
targets, duplicate/stale-share rejection, durable accounting, an explicit payout
policy, fees, signing and a reorganization policy. Build it after the worker API
and a verified GPU prototype. The dashboard alone does not provide these services.

Before public testnet: expand adversarial clock/retarget and partition tests,
recovery drills, operational monitoring, sustained fuzzing and independent review.
The timed mode remains experimental even when individual regression tests pass.
