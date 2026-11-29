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

## Next: external worker jobs

Define exact header bytes and CPU reference vectors before a worker backend.
Jobs need bounded lifetimes, non-overlapping nonce ranges, cancellation on a tip
change, authentication, request limits and independent validation of every result.
Reject duplicate, expired and wrong-target submissions. Exercise these rules with
a CPU reference worker before introducing GPU concurrency.

## GPU and pools

GPU support is not implemented. A prototype must reproduce the exact custom
header encoding and hash domain, then be measured on real hardware. The low
difficulty local fixture is not a useful hardware throughput benchmark. Existing
Bitcoin miners are not automatically compatible.

A pool is also not implemented. It requires share targets distinct from network
targets, duplicate/stale-share rejection, durable accounting, an explicit payout
policy, fees, signing and a reorganization policy. Build it after the worker API
and a verified GPU prototype. The dashboard alone does not provide these services.

Before public testnet: expand adversarial clock/retarget and partition tests,
recovery drills, operational monitoring, sustained fuzzing and independent review.
The timed mode remains experimental even when individual regression tests pass.
