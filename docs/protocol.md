# RubiKChain v1 — base protocol and extensions

Normative for this implementation. All monetary amounts and nonces are u64.
Integers are unsigned little-endian unless stated otherwise. H is single SHA-256.
Prefixes are literal UTF-8 without terminators; || means byte concatenation.
JSON is a storage/transport representation, never the canonical hash input.

The base rules below describe legacy **fixed-difficulty, fees-only** genesis.
The opt-in [RubikCoin policy](rubikcoin.md) replaces its supply/reward rules and
state/genesis commitments; [timed consensus](timing.md) adds timestamped headers
and a derived target. The selected genesis determines which rules apply. These
extensions require a separate chain/database, not an in-place migration.

## Transactions and state

Addresses are 32-byte Ed25519 public keys (recipient bytes need not be validated
until used to sign). Transfer signing bytes:

`rubik/tx/v1 || chain_id:u64 || sender:32 || recipient:32 || amount:u64 || fee:u64 || nonce:u64`.

Strict Ed25519 verification; signature exactly 64 bytes. ID:
`H(rubik/txid/v1 || signing_bytes || signature:64)`.

State is a BTreeMap ordered by raw address bytes. Root:
`H(rubik/state/v1 || count:u64 || (address:32 || balance:u64 || nonce:u64)*)`.
Zero accounts remain. Allocations must be unique; sum must fit u64.
Genesis difficulty_bits is one byte in 1..=24. Genesis identity:
`H(rubik/genesis/v1 || chain_id:u64 || difficulty_bits:u8 || initial_state_root:32)`.
Genesis height and chainwork are zero; its identity is the initial tip. Every
new deployment must use a unique chain ID. The demo uses 2026103102 and 8 bits.

Validate chain ID, positive amount and fee, signature, exact sender nonce,
checked amount+fee, funds and checked nonce increment. Debit sender, increment
nonce, credit recipient amount, credit miner fee, using checked arithmetic.
Resolve aliased accounts in that order. Sender must afford the full upfront debit.
Any failure leaves input state unchanged. Execute block transactions in list order
on a private snapshot; publish only after all commitments match. Total balances
always equal genesis supply. There is no coinbase or subsidy.

## Merkle tree and block

Leaf `H(rubik/leaf/v1 || tx_id:32)`; branch
`H(rubik/branch/v1 || left:32 || right:32)`. Duplicate the last node at odd levels.
Empty root `H(rubik/empty/v1)`. Header count disambiguates duplicate-last trees.

Header bytes:
`rubik/block/v1 || chain_id:u64 || height:u64 || parent:32 || miner:32 || transaction_count:u64 || transaction_root:32 || state_root:32 || target:32 || nonce:u64`.

Block ID is H(header bytes). Blocks have no signature. Changing miner, nonce,
parent, target or any commitment changes the work challenge. Limit: 1024 transfers
per block, 1 MiB JSON per parsed block, 4096 bytes per parsed transaction. Reject
unknown JSON fields; wire decoding does not replace semantic verification.

## Proof-of-Work and mining

Target T = 2^(256-difficulty_bits)-1, stored as a **32-byte big-endian** integer.
Interpret the hash as a big-endian integer too. Accept iff H(header) <= T AND
header.target equals the target derived from genesis. Miners cannot lower the
required work. Difficulty is fixed for the chain: no clock, timestamps or retarget.
Each block contributes floor(2^256/(T+1)) = 2^difficulty_bits work units; checked
u128 accumulated work. This fits all valid u64-height histories under the 24-bit
maximum. No floating point or measured elapsed time participates in consensus.

`Block::candidate` computes state and commitments. `mine(attempts)` checks at
most that many consecutive nonces, starting at the candidate nonce. It advances
to the next nonce on failed attempts and never wraps. A zero budget does nothing.
On exhaustion it returns MiningExhausted; the caller can retry with another budget.
Mining is an explicitly invoked local CPU task, never triggered by validation.

## Branches, reorganization and persistence

A block must reference a known, fully validated parent and have height parent+1.
Validate its work, transactions and roots against the PARENT's state. Unknown
parents and duplicate blocks are rejected without mutating chain state.
Select maximum accumulated work; break ties using lexicographically smaller raw
tip hash. With fixed difficulty, work order coincides with height order, but the
implementation explicitly stores and compares work. Reorganizations switch to the
winning branch's validated account snapshot, including balances and nonces.
Fees from disconnected blocks disappear with their branch state.

Store all accepted blocks in parent-before-child arrival order under consecutive
u64 keys (not canonical height). Atomically commit the block and chosen tip.
On restart, reconstruct every branch from genesis and re-evaluate fork choice;
reject gaps, duplicates, malformed blocks, wrong genesis or mismatched tip metadata.
Canonical height lookup follows the winning ancestry; hash lookup includes forks.
The legacy table names blocks_v0/metadata_v0 are retained only to detect old
metadata. Genesis binding rejects old protocol databases without resetting them.

## Limits and compatibility

v1 is a hard break from the original authority ledger: new domains, genesis,
header and consensus. No automatic migration. Use a new database; preserve old
files if needed. There is no finality, voting, staking or slashing. Fixed easy
work and full per-block snapshots are intended for local experiments; memory
and disk are not bounded over total history. Networking must add admission and
retention limits before public exposure. Resource pruning and difficulty changes
require a separately specified upgrade.

## RubiKChain name transition

The new `rubik/*/v1` domains deliberately separate this chain from earlier brand
builds. Demo chain ID changed to 2026103102. Old databases and signed transactions
are not migrated. Mempool policies in node.md are local admission policies, not
new block validity rules. Valid blocks need not follow local fee ordering.

## Peer transport

P2P uses `/rubik/sync/1` JSON request/response over libp2p TCP/Noise/Yamux.
Genesis identity and ancestry are checked on exchange; peers cannot supply a
trusted state snapshot or trusted chainwork. See [network.md](network.md) for
framing, batch and peer limits. This transport addition does not change the
RubiKChain v1 ledger format or require a new database.

## RubikCoin monetary extension

`rubik_coin_v1` requires empty genesis allocations and adds native issuance,
height-based halvings and locked rewards. Unlike the base rules above, fees are
locked together with subsidy for 100 blocks. Its state commitment includes
issuance and pending rewards. See [the full monetary specification](rubikcoin.md)
for exact encodings, the 42-million cap and integer rounding.

## Timed testnet extension

A separate opt-in genesis can now add timestamps and bounded 60-block retargeting,
with a 60-second target. The fixed-difficulty rules above still apply when `timing`
is absent. See [timed consensus specification](timing.md) for encoding, target/work
math, clock admission, compatibility and remaining mainnet limitations.
