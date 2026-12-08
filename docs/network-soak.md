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

The optional **Network soak** GitHub Actions workflow runs the same procedure on
Windows and Linux when manually dispatched. It does not run on every push. Its
artifacts contain only `report.json`, not node keys or configuration directories.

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

This fixture contains no transfers. The model does not independently reconstruct
the entire state tree; it compares state-root commitments and checks the known
empty-block reward balances. Rust replay independently validates stored blocks.

## Report and resources

The command prints a unique ignored directory under `target/network-soak-*`.
Its `report.json` is refreshed during the run and contains:

- Parameters, UTC timestamps, platform, Node.js version, Git revision, tracked
  change indicator, and SHA-256 hashes of the executable, harness and audit code.
- Checkpoint heads, epoch target transitions, exact work and reward expectations.
- Synchronization/recovery durations and final success or failure.
- Approximately 15-second process-memory samples and database file sizes, plus
  checkpoint samples. Windows uses `WorkingSet64`; Linux uses `/proc/PID/status`
  `VmRSS`. Restarted processes have different PIDs.

Unavailable memory samples are explicitly recorded with errors/warnings. They do
not invalidate an otherwise successful consensus check and are not zero usage.
These are sampled resident-memory observations, not peak allocation measurements
or proof that memory is bounded. Database sizes include allocated capacity.

Reports omit operator capabilities. A separate random capability is passed only
to each node's environment; helper subprocesses have it removed. Test databases
and generated P2P keys remain in the ignored run directory for inspection. The
script stops its child processes on completion or failure. Ctrl+C records an
interrupted report where possible and stops tracked children. Controlled process
termination is not a power-loss/disk-corruption simulation.

Reproducibility means repeatable procedure and verifiable inputs, not identical
block hashes or timings: real timestamps, random identities and scheduling vary.
The recorded Git revision may precede uncommitted harness changes; use the three
content hashes when matching a report to the actual files that ran.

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

## Limits and next work

This does not establish WAN behavior, multiple-host operation, multi-hour
stability, memory leak freedom, transaction load, hostile peers, partitions,
clock manipulation or GPU performance. The separate deterministic partition and
clock tests cover their specific failure cases. Next steps are longer monitored
runs with transfers and multiple miners, repeatable failure injection, resource
budgets based on measurements, and separate-machine deployment checks.
