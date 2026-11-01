# RubiKChain engineering journal

## 2026-10-31 — original ledger milestone

Started from an empty workspace. Implemented strict transaction signatures,
canonical commitments, atomic execution and redb persistence. The original v0
used one genesis authority. Its 18 tests and two restart demo runs passed locally.
The initial GitHub Actions run also passed on Linux and Windows. These results
refer to the previous authority protocol, not the new PoW release.

## 2026-10-31 — rebrand and consensus change

User selected RubiKChain and PoW. Renamed crates to rubik-core, rubik-storage and
rubik-node; updated documentation, CI, fuzz references and protocol domains.
The workspace directory stays D:/blockchainw because it is not a brand name.
The existing Git history is preserved; historical commits retain original names.

Implemented protocol v1: genesis-bound fixed difficulty, unsigned PoW headers,
nonce search with a budget, exact u128 chainwork, deterministic fork choice,
validated branch snapshots and durable fork replay. Fees only; no subsidy or
retargeting. Replaced authority tests with mined-block validation and added
specific fork/reorg/work tests. Old databases are intentionally incompatible,
remain untouched and require a new file for the v1 demo.

No automatic production mining, no peer service and no background CPU jobs were
started. Next: bounded mempool and three-node libp2p propagation/synchronization,
then the API/explorer. Dynamic difficulty needs a separate timing specification.
Final executed verification is recorded in testing.md.

## 2026-10-31 — RubiKChain, mempool and node lifecycle

Renamed core packages, CLI, protocol domains and the private GitHub repository
to RubiKChain at the user's request. New fixture chain ID: 2026103102. Historical
commits remain unchanged. Separate in-progress website files were not edited.

Added conservative contiguous-nonce reservations, bounded serialized-byte/count
pool limits, executable fee priority and disconnected-transaction recovery. Added
a Tokio single-writer actor, bounded fail-fast command queue, config validation,
chunked mining invalidation, JSON tracing and shutdown. CLI supports config
generation, run, startup signed-transfer files, Ctrl+C and finite mining runs.

Prior PoW GitHub CI passed. Local tests exercise reorg recovery, resource limits,
process restart and shutdown. P2P, secure wallet lifecycle and HTTP remain planned.

## 2026-10-31 — real peer exchange and recovery

Added libp2p TCP/Noise/Yamux with JSON request/response, bootstrap reconnect and
optional mDNS. Chose periodic bounded pull exchange rather than Gossipsub for
the first small network. Added genesis/ancestor checks, frame/batch/peer limits,
request timeouts and bounded temporary backoff. Per-peer cursors prevent sync
from repeatedly fetching the first batch of a longer competing branch.

Added three-node TCP tests for transaction relay, mining, observer restart and
competing histories; a separate test launches three OS processes and a late
observer. CLI now generates a localhost testnet. No explorer files were edited.
Protocol v1 and existing RubiKChain databases remain compatible.

## 2026-11-01 — localhost HTTP API

Added Axum endpoints for status, canonical block pagination, block/hash lookup,
accounts, pending/confirmed transaction lookup and signed transfer submission.
Reads run through the node actor. Canonical height and transaction inclusion
indexes are reconstructed from the existing arrival log and updated on reorg.
HTTP uses hex identifiers and decimal strings, bounded bodies/handlers/rate,
explicit browser origins and loopback bindings. CLI owns server shutdown; testnet
generation adds three API ports and a separate HTTP-format signed fixture.
Protocol and persisted RubiKChain v1 histories are unchanged.

## 2026-11-01 — connected local explorer

Added the existing website and a server-rendered /explorer route reading the
real HTTP API. Implemented bounded validated reads, exact integer strings,
block pagination, block/transaction/account search and explicit offline states.
Four adapter tests, TypeScript and production build passed. Browser verification
followed block 1 to its signed transfer and recipient balance 100, checked mobile
layout and node shutdown. Added separate website CI. Rust protocol is unchanged.

## 2026-11-01 — encrypted CLI wallet

Added independent rubik-wallet crate: OS-random Ed25519 seeds, fixed Argon2id
parameters and XChaCha20-Poly1305 authenticated encryption binding version/address.
TTY-only passwords, zeroizing secret buffers, exclusive file creation, offline
signing and bounded non-retrying HTTP submission/status/balance commands.
Tests cover corrupted envelopes, wrong passwords, immutable destinations,
exact integers, incorrect chain/receipt replies and real CLI submission through
mining and restart. Website files are owned by another agent and were not changed.
