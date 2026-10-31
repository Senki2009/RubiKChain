# Security assumptions

This is experimental educational software, not audited and not suitable for
real-value assets. The local demo uses publicly known deterministic keys.

Implemented invariants: strict Ed25519 verification, chain-bound signing bytes,
exact nonce matching, checked arithmetic, conservation of genesis supply,
all-or-nothing transaction/block execution, commitment validation, configured
authority validation, and genesis-bound persistence. Core acceptance assumes
SHA-256 and Ed25519 remain secure and storage/host are trusted.

One authority can censor or equivocate. There is no distributed consensus,
fork resolution, slashing, finality, or protection against long-range attacks.
Parser limits alone are not a peer-abuse defense. No network service is currently
exposed. Direct Rust constructors are trusted internal interfaces; use bounded
wire parsers before validating future external input.

Do not put private signing material in ledger types, logs, HTTP responses,
frontend code or committed configuration. Real wallet generation, encrypted
key files and OS permission handling remain required future work.

Restart replay detects invalid stored blocks but is not protection against a
host attacker who controls the executable and database. Power-loss fault
injection, independent audits and multi-platform CI results are not established
by this milestone's local tests. Report issues privately to the eventual
repository maintainer; a public reporting address is not configured yet.
