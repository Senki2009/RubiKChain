# RubikCoin monetary policy, version 1

Status: implemented **opt-in testnet consensus policy**, not a mainnet release.
Enable with `monetary_policy: "rubik_coin_v1"` in a new genesis. Absent/null retains
legacy fees-only behavior and unchanged legacy hashes. Existing databases and test
balances are not migrated. Unknown policies fail deserialization.

## Units and issuance

- Native coin: RubikCoin. No ticker is assigned by this specification.
- 1 coin = 100,000,000 atomic units; all consensus arithmetic uses checked integers.
- Maximum issued supply: 42,000,000 coins = 4,200,000,000,000,000 atomic units.
- No premine: genesis allocations must be empty, including zero-valued entries.
- Genesis height 0 issues nothing.
- At height h >= 1: `era = (h - 1) / 2_100_000` (integer division),
  `subsidy = 1_000_000_000 >> era`; for era >= 64 it is explicitly zero.
- Heights 1 through 2,100,000 pay 10 coins; height 2,100,001 pays 5 coins.
- Subsidy reaches zero at height 63,000,001. Fees may still produce rewards.
- Integer rounding yields 41,999,999.727 coins over the complete schedule, not
  exactly 42 million. There is no residual top-up or tail emission.
- The issued counter increases only by subsidy and may never exceed the cap.

## Block transition and maturity

Validation and candidate construction share exactly one transition:

1. Clone parent ledger state. Unlock the reward scheduled for this height.
2. Execute signed transactions in order. Debit amounts and fees, credit recipients,
   accumulate fees separately; fees cannot be spent by the miner in this block.
3. Add this block's subsidy and fees as one locked reward for the header miner,
   scheduled for height `h + 100`. A zero reward creates no entry.
4. Compute and validate the full state commitment, then commit atomically.

A reward from block 1 first becomes spendable in block 101. Both subsidy and fees
have this maturity. Balance means spendable confirmed balance; locked rewards are
separate. The mempool conservatively admits against the current spendable balance;
a newly matured balance is usable for pool admission after the maturity block.
There is no unsigned coinbase transaction to forge or duplicate. Rewards are derived
from height, validated transactions and miner address. They do not count as transfers
in the explorer's transaction list. The address supplied must be controlled by the
miner to spend future rewards; the example uses a public test key only.

## Commitments and forks

Wire block/header layout is unchanged. Networks are separated by genesis and cannot
interchange blocks. RubikCoin genesis hashes concatenate the domain
`rubik/genesis/rubikcoin/v1`, chain_id little-endian u64, difficulty u8, and the
initial full state root. The legacy genesis domain and state root remain unchanged.

The full monetary state root is SHA-256 over:
`rubik/monetary-state/v1 || account_state_root || minted_u64_le || count_u64_le || entries`.
Entries are sorted by unlock height, each encoded as `height_u64_le || miner_32 || amount_u64_le`.
Account state root retains its existing encoding. Locked balances and issuance are
therefore part of proof of work through the header state root. Each branch has its
own full snapshot. A reorganization replaces balances, pending rewards and issued
counter together; persisted blocks reconstruct the same state by replay.

## Test operation

From repository root, using the configured Rust toolchain:

```powershell
cargo run -p rubik-node -- init-node examples/rubikcoin-testnet.json target/rubikcoin-testnet
cargo run -p rubik-node -- check-config target/rubikcoin-testnet/node.json
cargo run -p rubik-node -- run target/rubikcoin-testnet/node.json
```

The output directory must not exist. These commands never overwrite an old chain.
The example uses distinct loopback ports 41021/42021, chain id 2026110301, and a
public fixture miner. Query `http://127.0.0.1:42021/v1/monetary` for exact atomic-unit
issuance data; `/v1/accounts/{address}` includes `locked_rewards` alongside balance.
Keep operator control disabled unless separately configured as documented.

## Default policy and current scope

The default RubikCoin genesis and `local:coin` website preset use fixed difficulty
without timestamps or retargeting. A 60-second target applies only to the separate
timed policy below; it is **not an enforced block interval**. Halvings are defined
in blocks, so calendar-time estimates are not guarantees.

The live website consumes the monetary metadata for exact coin amounts,
spendable balances and locked rewards. The [demo guide](demo.md) covers that flow.
An [experimental CUDA worker](cuda-prototype.md) is a separate mining client; it
does not change issuance or maturity. Pools, fiat valuation and public issuance
are not implemented. A public network still requires broader validation,
operational preparation and a fresh genesis, not a switch on an existing chain.

## Timed genesis option

An additional `timing` genesis field enables the separately versioned experimental
retarget policy. See [timing.md](timing.md); the old genesis is never migrated.
