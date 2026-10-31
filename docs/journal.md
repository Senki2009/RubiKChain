# Engineering journal

## 2026-10-31 — milestone 1

The supplied workspace was empty. Chose a three-crate workspace and wrote the
v0 protocol format before implementing it. Scoped the requested first working
milestone to a verifiable persistent ledger; multi-node PoS remains the target
defined in architecture.md.

Decisions: strict dalek verification rather than custom cryptography; canonical
binary commitment bytes rather than JSON hashes; BTreeMap account ordering;
explicit transaction count to disambiguate duplicate-last Merkle roots; cloned
state for transparent rollback; redb for a portable embedded database; history
replay instead of trusting serialized state snapshots.

The host initially had no Rust or C linker. Installed stable Rust GNU and a
workspace-local ignored MinGW toolchain to run actual checks. The initial
compiler package lacked libgcc_eh required by Rust GNU, so verification needed
a compatible compiler package (WinLibs POSIX MinGW). Formatting and strict
Clippy passed. All 18 protocol/property/storage tests passed. Two independent
CLI runs persisted and replayed height 1, then advanced to height 2 with the
expected balances. See testing.md for exact executed results. The first working
ledger milestone is complete; the full core phase still needs wallet lifecycle
work, and phases 3–6 remain as documented in the roadmap.

Remaining: design and test PoS v1, wallet key management, mempool, peer transport,
reorganization, API/explorer and reproducible multi-node deployment. No phase
claim includes those planned components. Next milestone should freeze the
validator/slot/fork rules and invariants before implementing consensus.
