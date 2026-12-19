# Bounded multi-epoch network check

This check runs three real node processes on one machine with loopback TCP/Noise,
real wall-clock timestamps, CPU mining and disposable RubikCoin balances. It
does not change the OS clock or expose public listeners. The default run crosses
three 60-block epochs; it is a short baseline, not an endurance certification.

## Run

Requires Rust with its linker and Node.js 22.18+; no npm dependencies are needed.
From the repository root:

```sh
cargo build --locked -p rubik-node
node --test scripts/tests/*.test.mjs
node scripts/check-network-soak.mjs
```

Use `--epochs 2` through `--epochs 6` for a different bounded length. Each phase
waits for height `epoch * 60 + 2`, with a 180-second mining deadline, then pauses
the source and validates the frozen chain. The default normally needs at least
three minutes because timestamps must increase by a whole second per block.
The frozen height can exceed the threshold while polling or sampling resources.
Setup, auditing and reconnection add time. Synchronization has a 45-second bound.
The script exits nonzero on a failed chain, reward, process or recovery check.

To include two concurrent miners and signed payments:

```sh
node scripts/check-network-soak.mjs --transfers
```

Transfer mode defaults to four epochs (at least four minutes) and accepts
`--epochs 4` through `--epochs 6`. Four epochs allow transaction fees to mature.
Both modes use disposable databases and publicly known test addresses.

The optional **Network soak** GitHub Actions workflow runs the same procedure on
Windows and Linux when manually dispatched. It does not run on every push. Its
artifacts contain only `report.json`, not node keys or configuration directories.
The workflow defaults to transfer mode with four epochs; its mode and length are
selectable. Transfer mode rejects lengths below four before starting any nodes.

### Timed transfer load

```sh
node scripts/check-network-soak.mjs --minutes 10
node scripts/check-network-soak.mjs --minutes 30 --drain-seconds 600
```

`--minutes` accepts whole numbers from 5 to 60, implies transfers, and cannot be
combined with `--epochs`. The duration window is measured with a monotonic timer
from node setup, including the same four initial epoch checkpoints and recovery
steps. If time remains after those checkpoints, both miners continue without
further planned pauses until the window ends. Unlike the ten-payment fixture,
submissions continue throughout the window, one at a time, waiting for three
observed confirmations before the next nonce. This is paced correctness traffic,
not a throughput saturation benchmark. A 2000-payment safety budget bounds report
and audit data; reaching that budget fails the check explicitly.

Once both the four initial checkpoints and the requested window have completed,
new submissions stop. A slow initial sequence can therefore also extend the
submission period beyond the requested minutes. Mining may continue for up to
180 seconds by default to obtain three observed confirmations for the final payment.
`--drain-seconds 30..900` sets an explicit whole-second budget and requires
`--minutes`. For longer runs, select the budget before starting: increasing PoW
difficulty can make the original three-minute bound too short. This does not
lower the three-confirmation requirement or turn a timeout into success. The
final checkpoint then independently replays every canonical block, checks all
submitted transaction IDs, account state and actual fee maturity, and reopens all
databases. Recent fees can correctly remain locked. The four initial checkpoints,
drain, audits and shutdown can make total runtime exceed the requested window.
Increasing PoW difficulty changes block/transfer frequency; a stalled drain fails
instead of being reported as success. This mode does not inject network faults.

The manual workflow exposes `duration` mode with 5/10/30/60-minute choices and
180/600/900-second drain choices (600 by default). Its epoch input applies only to
the other modes; its job timeout is 95 minutes.
Longer options are available for operator-run campaigns, not evidence that those
durations have already passed.

## Scenario and assertions

1. Start the paused source and first observer with a common timed genesis. Enable
   CPU mining only on the source, using a bounded budget of 4096 hashes per 20 ms.
2. At each checkpoint, Stop must freeze the tip. Active observers must agree on
   genesis, height, tip, cumulative work, state root, next target and timestamp.
3. After the first checkpoint, stop the first observer and start a late joiner.
   The late joiner catches up; the stopped observer misses the next epoch.
4. After the second checkpoint, restart the source on its persisted database and
   P2P identity, then restart the missing observer. The source must remain paused
   and preserve its target; the observer must catch up through ordinary sync.
5. After the final checkpoint, reopen all three databases. Check the same chain,
   reward totals and paused mining state on every process.

An independent JavaScript BigInt model reads every canonical block at each
checkpoint. It reconstructs the exact timed header, recomputes SHA-256, checks
PoW, parent linkage, increasing timestamps and empty transaction commitments,
and verifies retarget arithmetic and cumulative work. The boundary block uses
the old target. The model checks minted supply, locked rewards and the single
miner's spendable balance, including first maturity at height 101.

The default empty-block fixture contains no transfers. Its model does not independently reconstruct
the entire state tree; it compares state-root commitments and checks the known
empty-block reward balances. Rust replay independently validates stored blocks.

### Transfer mode

After the first checkpoint, the late joiner also mines, using a distinct reward
address. The source spends only matured block rewards, with no genesis allocation.
Starting at height 105, it signs ten transfers to a third address and submits each
once to the other miner. It waits for three observed confirmations before sending
the next nonce. An ambiguous submission fails the run rather than blindly resending.
Those confirmations are observations, not finality guarantees.

At every paused checkpoint, a separate Ed25519/BigInt model reconstructs the full
canonical account and locked-reward state from genesis. It validates transaction
IDs, signatures, Merkle roots, nonces and available funds, then recomputes each
block's state commitment. It tracks the actual canonical miner for every reward,
locks fees with the subsidy for 100 blocks, and checks conservation of issuance.
Every active node's balances, nonces and locked rewards must match that model.

The final checks require all ten transfers in the canonical chain, contributions
from both miners and matured transaction fees. Every node must resolve the same
confirmed transaction heights before and after all databases reopen. Concurrent
mining may create competing blocks, but this check does not force a reorganization
or measure a deterministic reorganization depth. Dedicated partition tests cover
forced fork recovery.
The [nonce-sequence recovery test](testing.md#partition-recovery-of-a-valid-nonce-sequence)
specifically checks valid orphan payments returning to the mempool, being relayed
to the other miner and maturing fees on the new branch. It uses scripted clocks
and is separate from this real-clock process harness.
A [three-cycle variant](testing.md#repeated-partitions-with-payments-on-both-branches)
also merges pending successors with orphaned predecessors under alternating
winning miners and checks 18 payments through fee maturity and restart.

## Report and resources

The command prints a unique ignored directory under `target/network-soak-*`.
Its `report.json` is refreshed during the run and contains:

- Parameters, UTC timestamps, platform, Node.js version, Git revision, tracked
  change indicator, and SHA-256 hashes of the executable, harness and audit code.
- Checkpoint heads, epoch target transitions, exact work and reward expectations.
- In transfer mode: submitted IDs/amounts/nonces, canonical transaction heights,
  per-miner block counts, account balances and total/matured fees in atomic units.
- Synchronization/recovery durations and final success or failure.
- Approximately 15-second process-memory samples and database file sizes, plus
  checkpoint samples. Windows uses `WorkingSet64`; Linux uses `/proc/PID/status`
  `VmRSS`. Restarted processes have different PIDs.
- Version 2 reports attach a process generation, height and mempool count to each
  observation. `resource_summary.instances` groups by node and generation, with
  first/last/min/max resident memory, observed memory delta, database start/end/max
  allocation and sample count. Even PID reuse cannot combine different starts.
  Failed sampling rounds remain unavailable, never zero memory usage.
- Duration reports include the requested minutes, the extra mining phase's start
  height, submission-stop time and drain completion time. New reports also record
  `drain_seconds` and the last observed height/pending transfer ID during draining,
  including on timeout. Older version 2 reports used the fixed 180-second budget.

Unavailable memory samples are explicitly recorded with errors/warnings. They do
not invalidate an otherwise successful consensus check and are not zero usage.
These are sampled resident-memory observations, not peak allocation measurements
or proof that memory is bounded. Database sizes include allocated capacity.
First/last deltas can reflect chain growth, caching and OS working-set changes;
they neither establish nor rule out leaks. Summary maxima are observed samples,
not continuous high-water measurements.

Reports omit operator capabilities. A separate random capability is passed only
to each node's environment; helper subprocesses have it removed. Test databases
and generated P2P keys remain in the ignored run directory for inspection. The
script stops its child processes on completion or failure. Ctrl+C records an
interrupted report where possible and stops tracked children. Controlled process
termination is not a power-loss/disk-corruption simulation.

Reproducibility means repeatable procedure and verifiable inputs, not identical
block hashes or timings: real timestamps, random identities and scheduling vary.
The recorded Git revision may precede uncommitted harness changes; use the recorded
content hashes when matching a report to the actual files that ran.

### Analyze resource observations

Use the read-only analyzer on one or more saved **version 2** reports:

```sh
node scripts/summarize-network-resources.mjs target/network-soak-RUN/report.json
node scripts/summarize-network-resources.mjs --from-height 122 --to-height 451 target/network-soak-FIRST/report.json target/network-soak-SECOND/report.json
```

Replace the example directories with the paths printed by your runs. The command
prints JSON; it does not start nodes, contact the network or modify reports. Each
report stays separate, with its status, file hash and build/harness identity.
Failed or still-running reports keep that status; analyzing them is not a passed
network check. After a forced process termination, a saved report can still say
`running`; only a completed `passed` report is success evidence. Missing input or
malformed resource observations fail without printing partial JSON.

For each node and process generation, the output includes the actual first/last
sample times and heights, observation span, height delta, RSS start/end/min/max
and delta, and database allocation. Height bounds are inclusive exact u64 values;
both must be supplied. Only existing observations inside that window are selected,
without interpolation. Compare the actual endpoints and sample counts: the same
window can select different heights and durations in different runs. Instances
with no selected observations are omitted; a single observation has zero span
and cannot establish stability. Heights can decrease on a heavier-chain reorg;
the output preserves signed deltas and counts observed decreases between selected
samples. Failed sampling rounds, including any partial readings, remain unavailable.

The current `Chain` implementation retains blocks and a cloned `Ledger` snapshot
for every accepted block, including side branches (`crates/core/src/chain.rs`).
`ChainStore::open` reconstructs these snapshots by replaying its arrival log
(`crates/storage/src/lib.rs`). There is no snapshot eviction in this path.
Canonical height alone therefore cannot explain all memory growth: accepted side
branches, account state, indexes, allocation and OS working-set behavior also
matter. These reports do not measure retained-object sizes or count every side
branch. Bounded state retention needs a separate design that preserves validation,
reorganizations, history queries and restart behavior; an RSS threshold alone
cannot provide it.

## Observed baseline — 2026-12-08

The default run passed locally on Windows in 191.777 seconds. The checkpoint
heights were 62, 122 and 183, with cumulative work 1088, 5312 and 23232. All three
databases reopened to the same final chain. Final issuance was 1830 test
RubikCoin: 830 spendable and 1000 locked on the fixture miner's address.

The late joiner converged in 535 ms; source restart plus the missing observer's
catch-up took 710 ms. These are observations on this one local run, not network
latency or throughput benchmarks. Sixteen sampling rounds produced 38 per-process
memory observations, ranging from 20,131,840 to 23,052,288 bytes (about 19.2–22.0
MiB). Each observed database file occupied 1,589,248 bytes of allocated file space.
No resource sample failed. All owned node processes stopped at completion.

`cargo build --locked -p rubik-node` and all 20 JavaScript tests (including four
nested cancellation cases) passed. The new audit tests cover the Rust-matched
header vector, integer target bounds, reward maturity and tampered chain data.
The manual GitHub workflow was added but has not been dispatched by this check;
these results do not claim Linux, remote CI or public-network validation.

## Observed transfer run — 2026-12-10

`node scripts/check-network-soak.mjs --transfers` passed locally on Windows in
254.476 seconds. Checkpoints reached heights 63, 122, 183 and 242, with cumulative
work 1152, 5312, 23232 and 89792. The two miners contributed 155 and 87 canonical
blocks. All ten payments were included at heights 106 through 134, and all 155
atomic units of fees matured by the final checkpoint.

Final issuance was 2420 test RubikCoin: 1420 spendable across all accounts and
1000 locked. The recipient held 10.00000045 coins. Full state commitments matched
the independent model at every block; every node retained the same balances,
nonces and confirmed transaction lookups after reopening its database.

Late join took 538 ms; source restart plus observer catch-up took 1157 ms.
Twenty sampling rounds recorded 50 process observations with resident memory
from 20,119,552 to 25,649,152 bytes. Database allocation stayed at 1,589,248 bytes
per file in those samples. No resource warnings occurred. The locked Rust node
build and all 24 JavaScript tests passed, including a mined-but-wrong-state-root
rejection test. The report is retained locally in the ignored
`target/network-soak-7u7Oem/report.json`. These results are one bounded local
run; the updated Windows/Linux workflow was not dispatched.

## Observed ten-minute run — 2026-12-14

`node scripts/check-network-soak.mjs --minutes 10` passed locally on Windows in
618.272 seconds, including final draining, auditing and restart. Initial
checkpoints reached 62, 122, 182 and 242; the final chain reached height 451 with
work 13,369,024. The two miners contributed 266 and 185 canonical blocks.
All 112 submitted payments were confirmed and resolved to the same canonical
heights on every node before and after reopening the databases.

Final issuance was 4510 test RubikCoin. Of 7448 atomic fee units, 4131 had matured
and 3317 remained correctly locked. The recipient held 112.00006216 coins.
Independent replay matched every block's state commitment and preserved issuance.
New submissions stopped after the ten-minute window; the last payment's observed
confirmations drained in about 4.7 seconds. The uninterrupted extra mining phase
started after the fourth checkpoint, about 254 seconds into the run.

Forty-three sampling rounds produced 118 per-process observations across eight
process generations, with no sampling errors. Observed resident memory ranged
from 20,099,072 to 30,285,824 bytes (about 19.2–28.9 MiB). Each observed database
file occupied 1,589,248 bytes. The three longer-lived instances showed:

| Node / generation | Samples | First RSS bytes | Last RSS bytes | Observed increase |
| --- | ---: | ---: | ---: | ---: |
| source / 2 | 31 | 22,679,552 | 29,675,520 | 6,995,968 |
| observer / 2 | 31 | 21,946,368 | 27,402,240 | 5,455,872 |
| late / 1 | 36 | 21,454,848 | 30,285,824 | 8,830,976 |

This establishes measured growth over this particular chain, not a memory bound
or leak conclusion. Final restarted instances have only one observation each.
All owned processes stopped. The locked Rust node build and all 27 JavaScript
tests passed. The raw report remains locally in ignored
`target/network-soak-9DiGkL/report.json`; the manual Windows/Linux workflow was not
dispatched. This earlier run did not cover thirty- or sixty-minute durations.

## Thirty-minute observation and drain timeout — 2026-12-15

`node scripts/check-network-soak.mjs --minutes 30` completed its observation
window on Windows but **failed** its final confirmation deadline after 1980.930
seconds total. The four initial audited checkpoints were 63, 122, 183 and 242.
Both miners continued until height 549; 145 transfers had been submitted. The
180-second drain expired before the final transfer reached three confirmations.
The original harness therefore did not reach its final audit/reopen phase and
its report remains failed: `target/network-soak-hg9UYJ/report.json`.

A separate one-off paused recovery audit reopened all three databases twice,
without mining additional blocks. They agreed on height 549 and work 121,634,496.
Independent replay verified every canonical block, signature, state commitment,
balance and reward, and all 145 transaction lookups matched on every node in both
rounds. The final payment was included at height 548, with **two** confirmations.
This confirms persisted inclusion, not the missing third confirmation. The audit
script and `recovery-audit.json` remain alongside the original local report; they
do not change its outcome or establish a successful thirty-minute end-to-end run.

The two miners contributed 300 and 249 canonical blocks. Replay found issuance
of 5490 test RubikCoin, with 12,035 atomic fee units: 7571 matured and 4464 locked.
The recipient held 145.00010440 coins. At the final tip, the next block required
work 4,194,304; the fixed drain budget had become restrictive as difficulty grew.
The new explicit drain option lets subsequent runs choose a larger bounded budget
in advance, while retaining timeout failures and the same confirmation requirement.

All 130 sampling rounds succeeded, yielding 380 process observations. Sampled RSS
ranged from 20,176,896 to 31,109,120 bytes (about 19.2–29.7 MiB). The longest
process generations showed the following observations:

| Node / generation | Sampled heights | Samples | First RSS, bytes | Last RSS, bytes | Delta, bytes |
| --- | --- | ---: | ---: | ---: | ---: |
| source / 2 | 138–549 | 120 | 23,150,592 | 31,109,120 | 7,958,528 |
| observer / 2 | 138–549 | 120 | 21,848,064 | 29,241,344 | 7,393,280 |
| late / 1 | 78–549 | 124 | 21,295,104 | 29,560,832 | 8,265,728 |

The late miner's sampled maximum was 30,265,344 bytes, above its final value.
Database allocation reached 2,641,920 bytes on both miners; the source's final
sample was 2,117,632 bytes, while the observer stayed at 1,589,248 bytes. Allocation
and working sets can fall as well as grow; final values are not observed maxima.

The executable, harness and three audit/report modules matched the ten-minute
run's recorded hashes. Selecting heights 122–451 makes the comparison narrower,
but does not force identical endpoints:

| Node / generation | Ten-minute heights | Ten-minute RSS delta | Thirty-minute heights | Thirty-minute RSS delta |
| --- | --- | ---: | --- | ---: |
| source / 2 | 138–451 | 6,995,968 bytes | 138–446 | 7,012,352 bytes |
| observer / 2 | 138–451 | 5,455,872 bytes | 138–445 | 5,558,272 bytes |
| late / 1 | 122–451 | 7,520,256 bytes | 122–446 | 7,102,464 bytes |

These are observations on different chains/schedules, not a regression threshold
or evidence of leak freedom. The known retained-snapshot cost described above
remains. A first attempt was interrupted before eight minutes when the execution
session disappeared; its report remained `running` and is not success evidence.
The incomplete report and a separate interruption note remain in
`target/network-soak-YfFT76/`. No remote workflow or Linux run was dispatched.

The updated analyzer and option parser pass all 34 JavaScript tests. A subsequent
`--minutes 5 --drain-seconds 600` validation attempt reached its four initial
audited checkpoints (63, 123, 182, 243), but its execution session was interrupted
before completion. Its saved `target/network-soak-yiU8kL/report.json` still says
`running`; none of its sampled processes remained when inspected. Neither
interrupted attempt supplies a completed live-run verdict. The completed repeat
below uses the larger drain budget and has its own report.

## Completed thirty-minute run — 2026-12-16

`node scripts/check-network-soak.mjs --minutes 30 --drain-seconds 600` passed on
Windows in **1859.737 seconds**, including final confirmation draining, auditing
and database restart. The requested thirty-minute window includes the initial
four checkpoints (heights 62, 123, 182 and 242). Continuous mining after those
checkpoints began about 254 seconds into the run. New submissions stopped at
30 minutes; the final payment reached three observed confirmations about 36.9
seconds later, within the selected 600-second drain budget.
This drain was also shorter than 180 seconds: the repeat establishes a successful
run with the new option, not that a larger budget guarantees success or caused it.

The final chain reached height **542**, cumulative work **91,807,844**, and nine
retarget boundaries. Both miners contributed: 282 and 260 canonical blocks.
All **139 transfers** resolved to the same canonical inclusion heights on all
three nodes before and after reopening their databases. The last transfer was
included at height 540. Independent replay checked header hashes, PoW, targets,
work, signatures, transaction commitments and every state commitment.

Issuance was 5420 test RubikCoin. Fees totaled 11,120 atomic units: 6966 matured
and 4154 remained locked. Available balances totaled 4419.99995846 coins and
locked rewards 1000.00004154, preserving issuance exactly. The recipient held
139.00009591 coins. Final database replay preserved the head, reward state,
balances, nonces and transaction indexes; mining remained paused after restart.

All 122 resource sampling rounds succeeded, producing 356 observations across
eight process generations. Sampled resident memory ranged from 20,140,032 to
31,318,016 bytes (about 19.2–29.9 MiB). The longer-lived instances showed:

| Node / generation | Sampled heights | Samples | First RSS, bytes | Last RSS, bytes | Delta, bytes |
| --- | --- | ---: | ---: | ---: | ---: |
| source / 2 | 138–542 | 111 | 23,199,744 | 31,318,016 | 8,118,272 |
| observer / 2 | 138–542 | 111 | 22,003,712 | 28,966,912 | 6,963,200 |
| late / 1 | 77–542 | 116 | 21,544,960 | 29,364,224 | 7,819,264 |

The late miner's sampled maximum was 30,089,216 bytes. Database allocation reached
2,641,920 bytes on each miner and stayed at 1,589,248 bytes on the observer.
All owned processes exited. Other development checks shared the host during this
run; the figures are observations, not throughput or resource-limit benchmarks.
The retained-snapshot limitation above remains.

The [unaltered JSON report](evidence/network-soak-2026-12-16.json) is committed
for review. Its SHA-256 is
`edf71c8c7ed3d533fec9cf35e788936b943225ca1cd90371ef4dd8469886d57b`.
It records source revision `2b13142a35d8409e4d423a17c92e2e94a346fc98`, a clean
tracked tree at launch, and the executable/harness/audit hashes. Later CI fixes
were not part of that executable. This is one local Windows run; it does not
replace the earlier failed run or establish a Linux soak result.

Reproduce the resource summary without running a node:

```sh
node scripts/summarize-network-resources.mjs docs/evidence/network-soak-2026-12-16.json
```

## Limits and next work

This does not establish WAN behavior, multiple-host operation, multi-hour
stability, memory leak freedom, high transaction load, hostile peers, partitions,
clock manipulation or GPU performance. The separate deterministic partition and
clock tests cover their specific failure cases. Next steps are longer monitored
runs with sustained transfers and multiple miners, repeatable failure injection,
resource budgets based on measurements, and separate-machine deployment checks.
The completed thirty-minute repeat above closes that bounded end-to-end check.
Retained-state diagnostics and bounded reconstruction/cache design
should precede claims of bounded memory; eviction must not reject otherwise valid
deep reorganizations or break historical queries and restart.
