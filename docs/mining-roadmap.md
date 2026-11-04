# Mining roadmap and current rewards

Current implementation uses one bounded CPU mining loop per node. The local panel
controls one selected-by-server node, never a browser-provided endpoint or miner
address. Workload settings alter process-local scheduling, not consensus target.

## Reward today

`crates/core/src/state.rs` credits each included transfer fee to the block miner.
There is no block subsidy or coinbase issuance. Empty blocks earn zero. Supply is
allocated by genesis and conserved by transfers. Local fixture coins are test data,
not a promise of market value. Reorganization can remove previously credited fees.

A future block subsidy requires a separate protocol decision: native asset units,
initial reward, issuance schedule and cap, maturity policy, consensus validation,
versioning/migration and tests. Do not implement issuance as a UI balance increment.

## GPU

GPU support is feasible but absent. A compatible worker must hash the exact custom
header bytes and domain, partition nonce ranges, cancel stale jobs and return
solutions for independent node validation. CUDA would target NVIDIA; other hardware
needs a suitable backend. First define a bounded external worker/job API and CPU
reference vectors, then measure real hardware. Current low fixed difficulty is a
local demonstration and not a useful GPU profitability benchmark. Existing Bitcoin
miners are not automatically compatible with this custom protocol.

## Pools

A pool is useful when independent workers want to combine work and distribute
rewards. It needs authenticated job distribution, share targets distinct from the
network target, duplicate/stale-share handling, durable accounting, an explicit
payout method and fees, transaction signing, and reorganization policy. It is not
just a dashboard or Start pool button. Stratum V2 is a useful design reference, not
a claim that this chain already supports it.

Suggested order: measured CPU telemetry and external jobs; reward/issuance and
network difficulty decisions; GPU proof of concept; then a testnet pool with
verifiable share accounting and payouts. None changes the current protocol until
separately implemented and tested.

References: [CUDA programming guide](https://docs.nvidia.com/cuda/cuda-programming-guide/)
and [Stratum V2 mining protocol](https://stratumprotocol.org/specification/05-mining-protocol/).

Update: opt-in RubikCoin testnet issuance is now implemented. The fees-only remarks
above describe legacy genesis. New genesis can enable the policy documented in
[rubikcoin.md](rubikcoin.md); GPU, retargeting and pools remain future work.
