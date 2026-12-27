# RubiKChain security assumptions

Educational experimental software, not independently audited or suitable for
real assets. Fixture keys are public. Never log or transmit private signing keys.
An experimental encrypted CLI wallet is implemented; recovery, password rotation
and independent wallet review remain outstanding. See [wallet limits](docs/wallet.md).

Implemented: strict Ed25519 transaction verification, chain-bound signing domains,
exact nonces, checked arithmetic, fixed-supply conservation, atomic state execution,
Merkle/state commitments, genesis-bound target validation, SHA-256 work checks,
maximum-work fork choice and verified branch replay. Consensus trusts established
Ed25519/SHA-256 primitives; disk and the local process are trusted.

There is no privileged producer key, PoS, slashing, BFT or irreversible finality.
A low-work chain can be rewritten cheaply. Equal-work tie breaking is deterministic
but permits strategic mining; fixed difficulty is for local tests, not deployment
with uncontrolled hashpower. Legacy chains redistribute fees only. The opt-in
RubikCoin testnet also pays a block subsidy with a 100-block maturity period.

JSON bounds and per-call mining budgets do not bound total history, account count,
CPU spent on streams of messages or stored branch snapshots. Networking is opt-in and the generated testnet binds localhost only.
Before public networking, enforce history and disk budgets,
orphan bounds and load tests. Chunked mining cancellation, a bounded local command
queue and reorg-aware mempool behavior now exist; network protection is limited to the connection/message/rate bounds in docs/network.md.

Existing protocol databases must not be migrated by silently changing genesis.
Use a fresh v1 file; old files fail validation and are left intact. Restart tests
are not power-loss tests. A host attacker can replace the program and database;
replay is not protection against such an attacker. CI success is not an audit.

Report issues privately to the repository maintainer. A dedicated public security
reporting address is not configured.

Node configuration limits command count, pending serialized bytes and hashing per
tick. Database I/O and state validation remain synchronous; history and branch
snapshots remain unbounded. Pending transactions are not durable. See docs/node.md.

P2P uses library-provided Noise authentication/encryption and ephemeral peer keys.
Genesis mismatch and malformed messages are rejected. Per-peer backoff is not
Sybil resistance. mDNS is optional and not tested in CI. Easy PoW and unbounded
branch history still make public adversarial deployment inappropriate.
