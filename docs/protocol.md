# AetherChain protocol v0 — first milestone

Status: implemented local deterministic ledger, not yet a network protocol.
All amounts are unsigned 64-bit atomic units. No floats, timestamps, rewards,
smart contracts, or implicit account creation balances enter execution.

## Encoding and identity

`H` is SHA-256. Concatenation is literal; all integers are fixed-width unsigned
little-endian. Domain prefixes below are literal UTF-8 bytes, without terminators.
Addresses are 32-byte Ed25519 public keys. A transfer signing message is:

`aether/tx/v0 || chain_id:u64 || sender:32 || recipient:32 || amount:u64 || fee:u64 || nonce:u64`.

Sign this message directly with Ed25519; use strict verification. The transaction
ID is `H(aether/txid/v0 || signing_message || signature:64)`. Signature is stored
as a byte vector in JSON, but exactly 64 bytes is required for validity. JSON is
only storage/transport representation and NEVER hashed. Reject unknown JSON
fields. Transaction parser accepts at most 4096 bytes.

State is a BTreeMap ordered by raw address bytes. State root is
`H(aether/state/v0 || account_count:u64 || (address:32 || balance:u64 || nonce:u64)*)`.
Zero-valued accounts remain in state. Genesis accepts unique allocations and
checks total supply fits u64. Genesis identity is
`H(aether/genesis/v0 || chain_id:u64 || authority:32 || initial_state_root:32)`.
The initial tip is genesis identity at height 0; genesis is not a normal block.

Merkle leaves are `H(aether/leaf/v0 || transaction_id)`; inner nodes are
`H(aether/branch/v0 || left:32 || right:32)`. Duplicate the last node at odd levels.
Empty root is `H(aether/empty/v0)`. The block header commits transaction count
to disambiguate duplicate-last Merkle trees.

Header bytes are `aether/block/v0 || chain_id:u64 || height:u64 || parent:32 ||
proposer:32 || transaction_count:u64 || transaction_root:32 || state_root:32`.
The proposer signs header bytes. Block ID is `H(header_bytes)`; signatures are
not part of the ID. Maximum 1024 transactions and 1 MiB of JSON per parsed block.

## State transition and block acceptance

1. Validate chain ID, strict signature, positive amount and fee, sender account,
   exact next nonce (initially 0), checked `amount + fee`, sufficient balance,
   and checked nonce increment.
2. Debit sender amount + fee; increment sender nonce; credit recipient amount;
   credit proposer fee. Resolve aliasing sequentially on the same account map.
   Sender must afford the full debit even for self-transfers.
3. All additions are checked. Any failure leaves original state unchanged.
4. A block must extend the exact tip at height + 1, use the configured genesis
   authority, have a valid proposer signature, and match count, Merkle root and
   post-execution state root. Execute transactions in listed order on a clone;
   commit only if every transaction and every commitment is valid.
5. Storage writes the block and tip metadata in one durable database transaction;
   in-memory state advances only after commit. Startup replays and verifies the
   contiguous history against the supplied genesis and rejects mismatches.

Invariant: sum of account balances equals genesis supply; fees redistribute
existing units. No minting or burning. Replayed transactions fail nonce checks.
Chain ID MUST differ between deployments; genesis identity additionally binds
the authority and allocations. Private signing keys never belong in ledger data.

## Temporary authority versus future PoS

This milestone authorizes one key from genesis. It has no validator registration,
stake selection, fork choice, finality, or reorganization support. Conflicting
valid authority blocks can exist; the local store accepts the first extension.
This is a test harness for the ledger, not a PoS implementation.

Proposed PoS v1 needs a new protocol version: stake-lock transactions, epoch
snapshots, deterministic stake-weighted scheduling, signed slot proposals,
persisted anti-double-signing records, equivocation evidence, and fork choice.
See architecture.md for constraints and unresolved decisions before implementing.
