# Timed testnet consensus: epoch_60_v1

Status: opt-in experimental testnet rules. Fixed-difficulty genesis configurations
remain unchanged. This policy may be combined with `rubik_coin_v1` issuance but
requires a **new genesis/database**; no activation on an existing chain is implied.

## Time rules

Genesis optionally contains `timing: { "genesis_time": <Unix seconds u64> }`.
Parameters below are fixed by this policy version, not operator knobs. Genesis time
must be at most `u64::MAX - 3600`; use the actual coordinated start time for a new
network. An operator can configure a future start, but mining waits for that time.

Each timed header must contain a u64 `timestamp`, strictly greater than its parent's
(timestamp at genesis for height 1). Untimed networks reject timestamps; timed
networks reject missing timestamps. Timestamps are seconds, never milliseconds.
The timed binary header uses `rubik/block/timed/v1`, the existing ordered header
fields, then timestamp little-endian u64 after nonce. Timestamp changes invalidate
PoW. Untimed header bytes/domain remain exactly unchanged.

Live node admission rejects a block if `timestamp > local_unix_time + 120 seconds`
(saturating addition). This applies to HTTP/actor imports and P2P through the shared
acceptance path. Future rejection does not persist the block; a later resubmission
can succeed. It can cause a peer response to be rejected under existing peer policy.
For a P2P batch, preceding valid blocks remain stored when a future block is
rejected. The existing temporary peer ban delays automatic bootstrap retries;
recovery is not immediate at the admission cutoff. A live loopback regression
checks eventual catch-up across a retarget after the timestamps become admissible.
Outbound bootstrap and mDNS connections use fresh ephemeral TCP ports. Reusing
the listening port prevented prompt reconnects on Windows with `AddrInUse` after
a future-response rejection; the regression exercises this recovery directly.
Operators need reasonably synchronized clocks. This is an admission rule, not a
wall-clock dependency of historical validation: storage replay and core validation
use only branch history, so restarting with a changed clock does not rewrite it.

The local miner waits when the wall clock has not advanced past the parent. It
refreshes the candidate timestamp and resets nonce as the clock advances; mining
and networking retain their existing bounded scheduling. No fake time is generated
to mine more than one local block per second. A candidate's nonce also resets when
its timestamp moves backward but remains after the parent. If the clock rolls back
during a successful hash search and the solved block is now more than 120 seconds
ahead, the CPU miner discards that solution and retries on a later tick instead of
terminating the node. Actual hash attempts remain counted; no block-found count or
reward is added for the discarded solution.

External job checks and submission both enforce the current future-time limit.
An unexpired job can temporarily return 409 after a clock rollback; cancellation
still works. Its original monotonic deadline remains unchanged even if wall time
jumps forward or backward. These cases are covered by per-node scripted clocks
in unit tests only; production configuration and APIs cannot override the clock.

## Target and work

The target has the form `T = q * 2^192 - 1`. Its first 8 big-endian bytes encode
`q - 1`; its remaining 24 bytes are `ff`. This permits fractional adjustments
between the old integer-bit levels while keeping exact u128 arithmetic.

- Initial `q = 2^(64 - genesis.difficulty_bits)`.
- Minimum q = 2^40 (hardest); maximum q = 2^63 (easiest).
- Work per block = `floor(2^256 / (T + 1)) = floor(2^64 / q)`.
- Bounds retain the existing 1–24-bit experimental mining range. They are not a
  proposed mainnet security budget; hashrate beyond them cannot be compensated.

Every block must use the exact target derived from its parent's branch state.
Cumulative work adds the work of the target **used for that block**, with checked
u128 addition. Fork choice remains highest accumulated work, then smaller tip hash.
Height alone never determines the winning branch.

## Retarget boundary

Target spacing is **60 seconds**; each epoch has **60 blocks**, expected span 3600
seconds. Epoch start is genesis time initially, then the preceding boundary block's
timestamp. At heights 60, 120, 180, ...:

1. Validate and count the boundary block using the old target.
2. `elapsed = clamp(boundary_time - epoch_start, 900, 14400)`.
3. `new_q = clamp(floor(old_q * elapsed / 3600), 2^40, 2^63)` using u128 multiplication.
4. Store this block's time as epoch start and use new_q for the **next block**.

Thus exactly 60 intervals enter each adjustment. An on-time epoch preserves q;
half the expected duration halves q and approximately doubles difficulty. Target
quantization is explicit integer flooring. Before global limits/rounding, each
adjustment changes q by at most 4x. There is no special delayed-block exception.

## Commitments, replay and forks

Timed genesis is SHA-256 of `rubik/genesis/timing/v1 || base_genesis_hash ||
genesis_time_u64_le`. Base genesis already commits to chain ID, initial difficulty,
allocations and the selected monetary policy. This isolates old networks and binds
the timing mode and start time. The timing context (last time, epoch start, q) is
derived from authenticated headers and retained per branch. Account/reward state
commitment formats remain unchanged. Replay reconstructs timing as well as balances;
a reorg selects the winner's timing context along with all other ledger state.

## API and UI compatibility

Status includes `difficulty_policy` (`fixed` or `epoch_60_v1`), `next_target`,
`next_work` (decimal string), `last_timestamp` (decimal string or null),
`initial_difficulty_bits`, and `target_block_seconds` (60 or null).
The older `difficulty_bits` field remains the **initial genesis setting** in timed
mode: it is not the current difficulty. Consumers must use next_target/next_work.
Timed block reads add a decimal-string `timestamp`; legacy reads omit it.

The default local website launcher still uses the untimed fixture chain. RubikScan
and the mining panel now read timing policy, exact next-block target/work and
monetary metadata. Timed block detail shows Unix seconds. The chart remains
height-based; no hashrate or time-series throughput is inferred.

## Start a new timed RubikCoin testnet (PowerShell)

All peers must share the exact generated genesis. Generate once and distribute the
public configuration; do not independently pick genesis times on different machines.
The directories/files below must be unused.

```powershell
New-Item -ItemType Directory -Path target -Force | Out-Null
$timedSpec = Get-Content examples/rubikcoin-testnet.json -Raw | ConvertFrom-Json
$timedSpec.chain_id = '2026110401'
$timedSpec.listen = '/ip4/127.0.0.1/tcp/41031'
$timedSpec.api_listen = '127.0.0.1:42031'
$timedSpec | Add-Member timing @{ genesis_time = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }
$timedSpec | ConvertTo-Json -Depth 10 | Out-File target/rubikcoin-timed-spec.json -NoClobber
cargo run --locked -p rubik-node -- init-node target/rubikcoin-timed-spec.json target/rubikcoin-timed
cargo run --locked -p rubik-node -- check-config target/rubikcoin-timed/node.json
cargo run --locked -p rubik-node -- run target/rubikcoin-timed/node.json
```

This uses a public fixture miner. Ctrl+C stops the node. Timestamps and difficulty
will affect block rate; 60 seconds is a feedback target, not a promise that each
block arrives on time. Halving remains height-based.

## Limits and next validation

Worker checks now exercise the height-60/61 boundary in both retarget directions,
stale jobs after a shorter/heavier branch wins, and a future parent that must
delay job creation even after Stop/Start. `node scripts/check-worker-timed.mjs`
runs four real worker processes through an epoch and independently checks target,
work, timestamps, locked issuance and restart. See [test details](testing.md#timed-workers-and-retarget-boundaries).

Two live actors with independently controlled test clocks additionally exercise
future-block rejection, bootstrap recovery at the exact admission boundary, and
P2P reception while mining waits after a local rollback. Database replay/restart
preserves history even with a clock earlier than genesis. The four-block scenario
uses real loopback TCP/Noise in one process, and production has no clock override.
A separate combined scenario partitions two live miners, rolls back their clocks,
mines competing branches with opposite retarget directions, and reconnects them.
It checks that cumulative work wins over height, orphan rewards roll back, and
mining resumes with the winning target. This covers one epoch boundary per fork.
Separate [multi-process soak checks](network-soak.md) cover real-time mining and
payments across several epochs with replay and resource observations. Combined
clock/partition faults over sustained multi-epoch runs and separate-machine
operation remain unverified.

A capped epoch retarget cannot guarantee stable timing under extreme hashrate
changes, adversarial timestamp selection or majority control. Strict parent time
and a local future limit reduce the allowed timestamp space; they are not a proof
against time-warp attacks. Sustained simulations and broader clock-skew/partition testing,
stronger mainnet bounds, independent review and network release policy remain work.
The testnet policy is not a mainnet consensus recommendation.
