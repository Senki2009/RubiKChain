# Testing and reproducibility

## Narrated English edit — 2026-12-20

The [voiced edit receipt](evidence/demo-video-voiced-en-2026-12-20.json) records
a 156.6-second 1080p/30 H.264/AAC version using the supplied English narration.
Spoken headings were removed, all 15 paragraphs retained and scene holds
shortened without accelerating the voice. Audio overlaps inside measured
pauses removed the initial digital-silence join warnings. Final content checks
passed with zero detected dropouts, zero flashes, −14.4 LUFS and −1.1 dBTP;
the final file identity also passed. One warning remains: no selectable
subtitle stream. Scene explanations are burned in and narration SRT is local.
Frames and a local ASR transcript were reviewed; this is not a claim of a full
human listening review. This edit reuses the earlier rehearsal and adds no
new core or website test coverage.

## English walkthrough and wallet language — 2026-12-20

The [full English rehearsal](evidence/demo-rehearsal-en-2026-12-19.json) passed
on 19 December using a production website build and an isolated real node.
All 15 recorded scenes were checked for Cyrillic UI text. Start/Stop, the exact
1.23456789-coin transfer, pending/confirmed observations and database reopening
passed. Height 202, tip, state root, accumulated work and recipient balance
matched after restart; all owned processes exited. The report identifies base
revision `cc8c40c` with tracked changes, not a clean final commit.

The [English video receipt](evidence/demo-video-en-2026-12-20.json) records a
204.4-second, 1080p/30 H.264 edit with 15 scenes and 0.4-second crossfades.
Full decoding and delivery checks passed: 13 PASS, 0 FAIL, 2 WARN for absent
audio and selectable subtitles. English captions are burned in; a separate
SRT and a [417-word narration script](demo-narration.en.md) are available.
The first edit's generated silent audio failed audio checks; the final v2
removes that track. A 12-frame sheet and three larger frames were inspected,
including a transition. This was a sampled review, not full playback.

Wallet presentation now supports `/wallet?lang=en`; Russian remains the default.
The existing 32 unit tests and the additional language helper test passed,
as did TypeScript and the production build. Three wallet browser scenarios
passed against an isolated production demo server, covering exact amounts,
language switching, errors, desktop/mobile overflow and axe accessibility.
Earlier browser runs found an accessible-label mismatch and an incorrect test
expectation about preserved address state; both were corrected before that run.
Windows development-server teardown hung during earlier attempts; owned
processes were stopped and the final run used a production-server wrapper.
No Rust or protocol changes were made, and the Rust suite was not rerun for
this presentation change. These checks do not establish mainnet readiness.

## Recorded real-node walkthrough — 2026-12-19

A local Windows/Chromium rehearsal passed against the production website build
and an isolated fixed-difficulty RubikCoin node. It exercised the actual Start/
Stop buttons, downloaded a transfer request, signed it outside the browser with
a public fixture key, submitted it explicitly, observed pending then confirmed,
and reopened the node database. Tip, height 213, state root, accumulated work and
the recipient's exact 1.23456789 balance matched after restart; mining was paused.
All owned node/site processes exited and no page JavaScript errors were observed.

The [unaltered rehearsal report](evidence/demo-rehearsal-2026-12-19.json) records
base revision `19b7ef3`, the recording script and executable hashes, changed-tree
status, transaction ID, before/after observations and 15 timed explanatory cues.
The [recording guide](video-demo.md) describes the conditions and reproduction.
The initial quick rehearsal found a missing authorization header in the new
recording script's mining-state read; the corrected quick and full runs passed.
This is local evidence, not a new network soak or an interactive CLI password test.
Rust build, website production build, TypeScript and recording-script syntax
checks also passed. Separate [video delivery checks](evidence/demo-video-2026-12-19.json)
completed: 205.167 seconds, 1080p/30 H.264, full decode and 13 passing checks,
no failed checks. The two warnings are intentional absent audio and absent
selectable subtitles; Russian explanations are burned in. A 12-frame contact
sheet and two larger frames were visually inspected, not every second of footage.

## Recovery test follow-up — 2026-12-17

The completed [Rust workflow for `5447aad`](https://github.com/Senki2009/RubiKChain/actions/runs/50114890801)
passed on **Windows and Linux**: formatting, strict workspace/all-target Clippy,
all 104 tests on each OS, and the CLI persistence/startup checks. All 11 network
scenarios passed in 83.20 seconds on Windows and 61.10 seconds on Linux. Results
were reviewed on 19 December. This is one passing run of the bounded scenarios;
it does not establish multi-hour endurance or sustained high-load recovery.

The [Explorer workflow for `75f5ed5`](https://github.com/Senki2009/RubiKChain/actions/runs/49823141302)
passed after the snapshot-race correction described below. Its
[Rust workflow](https://github.com/Senki2009/RubiKChain/actions/runs/49823141346)
passed on Linux. Windows passed the live partition scenario but timed out in two
other scenarios while waiting for a fixed tip: RubikCoin conflicting-spend reorg
and the three-node relay/restarted-observer test. The old 15-second helper did
not include the final node status, so those logs do not identify the exact cause.

Earlier [Windows diagnostics for `8d13759`](https://github.com/Senki2009/RubiKChain/actions/runs/49822039325/job/153506763023)
showed a distinct recovery limit under aggressive test mining: both peers were
connected with zero rejected blocks, yet still held competing spends at heights
437 and 607 after the 45-second recovery window. Accepting either winning branch
corrected an invalid test assumption but did not, by itself, solve that timeout.

Commit `5447aad` bounds production in the fixed-difficulty recovery scenario:
after building the split, the existing authenticated API changes both miners'
timers to one second before reconnecting transport. Both miners remain enabled;
the test still requires live height progress, agreement on exactly one spend,
rollback, canonical indexes and replay within the original 45-second window.
The timestamp-paced variant is unchanged. This tests recovery under bounded
load; it does not establish sustained throughput at the previous 30/60ms timers.
At one-bit difficulty, producer rate can exceed a debug node's durable import
capacity, which remains a performance limitation.

The shared fixed-tip helper now allows 60 seconds and reports its expected tip
and last observed status. That bounded window allows for a 30-second peer cooldown,
redial and durable imports; it is not a measured latency guarantee or proof that
cooldown caused the earlier failures. Locally, all 11 network scenarios passed
in 63.79 seconds on Windows with Rust 1.100.1 GNU. Formatting and workspace/
all-target Clippy with warnings denied also passed.

The [Explorer workflow for `5447aad`](https://github.com/Senki2009/RubiKChain/actions/runs/50114891040)
passed on Ubuntu: 32 website tests, 34 worker/harness tests, TypeScript, production
build, the fresh three-node website check, built-in CPU RubikCoin integration,
worker protocol/load/timing checks and the external-worker website integration.

## Demo verification and CI repair — 2026-12-16

Local Windows checks passed: all 32 website unit tests, production build,
TypeScript, the isolated `test:coin -- --skip-build` flow and the live-wallet
Chromium scenario (one test, 10.9 seconds including server lifecycle). The latter
checks a real 1.23456789-coin transfer from pending to confirmed, desktop/mobile
overflow, axe findings and explicit API error recovery. It signs with a public
fixture key in the test process, not an interactive user wallet. See the
[demonstration guide](demo.md) and [captured screens](screenshots/README.md).

The initial browser run passed its assertions but needed manual termination of
its owned Next.js server because the restricted execution environment blocked
Windows process-tree cleanup. The repeated run with that permission completed
and cleaned up normally. This was not a change to application code.

Inspection of GitHub's checks for `2b13142` found two failures: Rust 1.100.1's
unreachable-code lint in the libp2p-generated composite behaviour and the legacy
website check reading a missing fixture from an existing data directory. Commit
`1cc8686` confines the generated-code lint exception to a macro-only module,
handles the infallible builder result explicitly, and gives `test:live` a fresh
isolated network directory. Existing incomplete local data is reported rather
than overwritten. The strict `-D warnings` policy and connection limits remain.

Rust 1.100.1 formatting, workspace/all-target Clippy and all 18 library tests passed
locally. The fresh three-node website check also passed. A separate incomplete-
directory fixture returned an explicit error and remained empty. Remote CI and
the longer soak observation have separate results; these local checks alone do
not establish either outcome.

The [GitHub Explorer run for `1cc8686`](https://github.com/Senki2009/RubiKChain/actions/runs/49760966903)
also passed on Ubuntu: website/worker unit tests, TypeScript, production build,
fresh legacy and RubikCoin integrations, external-worker concurrency/timing
checks and the website's external-worker flow.

The [same revision's Rust CI](https://github.com/Senki2009/RubiKChain/actions/runs/49760967016)
passed all 104 tests and CLI checks on Linux, but Windows timed out in the live
fixed-difficulty partition scenario. The test assumed that the initially leading
miner must retain its winning spend while both miners continued working. A
shorter mining timer does not guarantee that under different CPU/disk scheduling.
The scenario now accepts either actual winning spend, requires both live nodes
to agree on exactly one, and then checks rollback, canonical indexes, replay and
work at least as high as both isolated branches. Timeout diagnostics include
both heads, peer/rejection counts and observed recipient balances. The original
45-second deadline remains. This corrects a test assumption; the original CI log
alone did not expose which node state caused its timeout.

The unchanged isolated scenario passed locally in 10.11 seconds. After the test
correction, all 11 network scenarios passed in 65.12 seconds on Windows with Rust
1.100.1 GNU; workspace/all-target Clippy with warnings denied and formatting also
passed. The correction is commit `8d13759`; local observations and remote runs
remain separate evidence.

The [Explorer run for `8d13759`](https://github.com/Senki2009/RubiKChain/actions/runs/49822039513)
exposed a separate race: the fixture recipient was observed with 100 units, but
a later unpinned read returned zero while two miners were still competing.
The launcher had treated the earlier inclusion as a stable snapshot. Commit
`75f5ed5` preserves the live control checks, then pauses all three owned nodes,
waits for matching tip/state/work and lets one miner confirm the fixture on all
nodes. It pauses again for the address/block/history/mempool assertions and
checks that the head stays fixed. Finally it restores and verifies every previous
mining-enabled state, including in `--check`. The complete isolated local flow
passed after that change; no balances are mocked and no fixture is resubmitted.

A separate [thirty-minute Windows soak](network-soak.md#completed-thirty-minute-run--2026-12-16)
completed successfully on the earlier `2b13142` executable: 139 transfers,
height 542, independent replay and all three databases reopened. Its committed
raw report records provenance and resource observations. This does not validate
the later code changes or establish multi-hour stability.

## Executed results - 2026-10-31

On Windows x86_64, Rust 1.99.1 GNU with the local WinLibs MinGW linker:

* `cargo fmt --all -- --check`: passed.
* `cargo clippy --workspace --all-targets --locked -- -D warnings`: passed.
* `cargo test --workspace --locked`: passed, 47 unit/integration/property tests
  (15 ledger, 7 PoW/branch, 5 mempool, 4 storage, 4 actor/network unit,
  6 lifecycle, 5 live-network and 1 three-process test), zero failures.
* Fuzz target formatting check: passed; fuzz targets were not built or run.
* Two separate `cargo run --locked -p rubik-node -- demo <fresh-rubik-pow-database.redb>`
  invocations: passed, persisted/replayed heights 1 and 2. Final balances were
  Alice 999798, Bob 200, miner 2, conserving the 1,000,000-unit allocation.

The second block hash was
`00954dfa7f9ccc4b3cdbb013f3719cabf5631fd70ad018b983d3c4c13919bda2`.
Second-block nonce: 20; accumulated work: 512 at difficulty 8.
These are local observed results, not remote CI results or network benchmarks.

The configurable node was also run via `init-demo` and `run`: it mined two empty
blocks and exited with height 2, chainwork 512 and zero pending transactions.
Lifecycle tests spawn the CLI twice and verify persisted heights 2 and 4, and
refusal to overwrite an existing config. Actor tests verify submitted-transfer
mining, reorg recovery, stale-candidate invalidation, queue bounds, malformed and
oversized input rejection, shutdown during unsolved mining and handle-drop exit.
OS-level Ctrl+C delivery was not automated; shutdown through the same actor
command path was tested. The prior PoW GitHub workflow completed successfully.

## Commands

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo run --locked -p rubik-node -- demo rubik-pow.redb
cargo run --locked -p rubik-node -- demo rubik-pow.redb
```

Windows convenience: `./scripts/check.ps1`. Standard installations need stable
Rust plus their platform linker. On this development host the script detects
the ignored local WinLibs MinGW installation under `tools/`.

## Coverage

Protocol integration tests exercise signatures, canonical encoding, chain/nonce
replay protection, positive fees, insufficient funds, balance and nonce overflow,
sender/recipient/miner aliasing, supply conservation, atomic rollback,
PoW checks, all block commitments, Merkle odd/empty cases, genesis ordering
and identity, block count limits, bounded parsing and unknown-field rejection.

Property tests generate transfer amounts/fees to verify conservation or exact
rollback, and arbitrary byte payloads to exercise both bounded parsers. Proptest
uses its default case count; preserve reported failure seeds for regressions.
PoW tests cover exact target/work, easier-target rejection, invalid work, bounded
mining and nonce exhaustion, chainwork overflow, order-independent tie breaking,
winning side-branch extension, unknown parents and invalid branches. A property
test compares target ordering to leading-zero bit counts.
Storage integration tests verify restart and continued production, indexed block
reads, rejection of wrong genesis and repeated blocks, and detection of altered
blocks/tip metadata. Reorg tests verify rollback of recipient balances, canonical
nonce and supply, side-branch persistence, and restart after switching branches.
They do not simulate abrupt power loss.

## Fuzzing

Separate cargo-fuzz targets live in `fuzz/`. On a supported nightly Rust/Linux
environment with cargo-fuzz installed:

```sh
cargo +nightly fuzz run parse_transaction -- -max_total_time=60 -max_len=8192
cargo +nightly fuzz run parse_block -- -max_total_time=60 -max_len=1048577
```

Seed corpora with valid serialized transactions and blocks as well as malformed
JSON. Random-byte parser property tests are useful but are not a substitute for
a coverage-guided campaign. Fuzz targets have not been run on this Windows host.
The GitHub Actions workflow configures Linux and Windows build/lint/test/demo
jobs. The preceding authority and PoW commits passed remotely; the current
RubiKChain node change must be checked against its own workflow run.

## Benchmark methodology (no measurements yet)

Use release builds, a fixed committed input seed, and document CPU, RAM, OS,
Rust version and git revision. Separate signature verification, Merkle building,
transaction execution, durable commit latency, and replay throughput. Vary
account count and transactions per block; report warm-up, sample count, median,
p95 and peak memory. Include disk sync costs and rejected-input workloads.
Later measure propagation latency, catch-up throughput and reorg cost on three
processes with controlled delay/loss; do not call single-process transfer loops
network throughput. No performance numbers are claimed by this repository.

## Outstanding validation

Public/adversarial network testing, sustained partition/churn and load campaigns,
Browser/explorer flows, HTTP load testing, Docker deployment, sustained fuzz campaigns, crash/power-loss
fault injection and benchmarks remain outstanding.

## Bounded multi-epoch process check

`node scripts/check-network-soak.mjs` runs a separate real-clock, three-process
scenario, defaulting to three epochs. It checks exact header hashes/PoW, targets,
work, reward maturity, late join, a missing observer, source restart and reopening
all databases. It writes checkpoint/recovery data and sampled memory/database
sizes to an ignored JSON report. See [instructions and limits](network-soak.md).
With `--transfers`, the default is four epochs: two miners, ten signed payments
from matured rewards and independent reconstruction of signatures, Merkle roots,
account state, locked rewards and fee maturity. Transaction lookups and balances
must agree on every node before and after the final restart. This mode accepts
`--epochs 4`, `--epochs 5` or `--epochs 6`.
The optional `Network soak` workflow provides manual Windows/Linux runs and
report artifacts; it does not add several minutes to each normal push.
`--minutes 10` instead enables a ten-minute observation window with continuing
paced transfers, followed by bounded confirmation draining and final replay.
The accepted range is 5–60 minutes, mutually exclusive with `--epochs`. Resource
summaries separate process generations so restarts do not conceal a high-memory
instance. See [timed load semantics](network-soak.md#timed-transfer-load) for what
counts toward the duration and the limits of sampled memory measurements.
On 2026-12-08 the default local Windows run passed in 191.777 seconds, reaching
height 183 through three epochs and restoring identical heads/rewards on all
three databases. All 20 JavaScript tests and the locked node build passed.
See the [observed baseline](network-soak.md#observed-baseline--2026-12-08) for
work, rewards, resource samples and the limits of these measurements.

On 2026-12-10 the local Windows transfer run passed in 254.476 seconds, reaching
height 242 across four epochs. Both miners contributed canonical blocks; all ten
payments and all 155 atomic fee units survived full replay and restart, with fees
matured at the final checkpoint. The locked node build and 24 JavaScript tests
passed. See the [transfer-run results](network-soak.md#observed-transfer-run--2026-12-10).

On 2026-12-14, `--minutes 10` passed locally on Windows in 618.272 seconds,
reaching height 451 with 112 confirmed payments. Forty-three resource sampling
rounds succeeded; balances and canonical transaction lookups survived restart.
The locked Rust node build and all 27 JavaScript tests passed, including duration
argument bounds and resource-summary behavior across process generations and
missing observations. See the [timed-run measurements](network-soak.md#observed-ten-minute-run--2026-12-14)
for exact fees, memory growth and limitations.

On 2026-12-15, a thirty-minute Windows observation reached height 549 with 145
submitted transfers, but failed the 180-second final confirmation deadline. A
separate paused audit reopened all databases twice and independently verified the
full chain, balances and all 145 inclusions. The last payment had two confirmations,
not the required three; the original run remains failed. All 130 resource sampling
rounds succeeded. See the [timeout and resource comparison](network-soak.md#thirty-minute-observation-and-drain-timeout--2026-12-15).
The harness now accepts an explicit `--drain-seconds 30..900` with `--minutes`
(CLI default 180); it preserves the confirmation requirement and records the
budget and last drain observation. The [read-only resource analyzer](network-soak.md#analyze-resource-observations)
compares saved version 2 reports by process generation and sampled height window.
All 34 JavaScript tests pass. The new 600-second budget was accepted in a local
five-minute attempt, but that execution was interrupted after its fourth initial
checkpoint; it is not a successful end-to-end validation of the new option.


## P2P verification - 2026-10-31

Local checks passed with libp2p 0.56.0. Live TCP/Noise tests establish three nodes,
relay a signed transfer to a miner, and compare canonical roots. An observer is
stopped, the chain advances by at least 35 blocks, and the observer restarts and
catches up. A competing 38-block branch replaces a 20-block branch, proving that
per-peer sync cursors progress past the 16-block batch limit.

Two live miners and one observer converge after mining is paused. Different
genesis nodes are disconnected without importing history. An occupied listener
port reports failure instead of leaving a silently disconnected process. Codec
and response tests reject oversized/malformed JSON, unexpected genesis, invalid
work, noncontiguous ancestry and excessive block counts.

The process integration test starts THREE separate rubik-node executables with
separate redb databases. One accepts a fixture transfer, another mines, and the
third starts after the miner has stopped. The live observer relays the history
to the late observer; all persisted account roots and transfer balances agree,
and both observers agree on the tip. A miner's final empty block may not have
been delivered before its exit, so this process test does not require its final
tip to equal the observers' tip. Exact three-node tip equality is checked by the
live paused-miner test. Tests clean up child processes on failure.

`init-testnet` was also executed and produced three configs plus the signed
fixture transfer. No background network was left running. mDNS/LAN multicast
and OS-level Ctrl+C delivery were not automated. These tests do not establish
Byzantine security, production throughput or behavior under unlimited peer churn.

## HTTP verification — 2026-11-01

`./scripts/check.ps1` passed: formatting, Clippy with warnings denied and all
52 tests. Five new HTTP tests cover real TCP submission → mempool → mining →
confirmed lookup → balance, restart/rebuilt indexes, a competing branch and
reconfirmation, pagination, malformed/oversized/replayed transfers, origin/CORS
checks, occupied API port and finite CLI shutdown with database reuse.

The existing three-process P2P integration also passed. The previous P2P commit
5351113 passed GitHub CI on Linux and Windows. HTTP tests currently establish
local correctness; idle-connection floods, sustained HTTP load and the actual
explorer/browser integration remain untested. No node is left running by tests.

## Wallet verification — 2026-11-01

The workspace suite passed after wallet integration (52 existing tests plus five
initial wallet tests). Final wallet-only rerun passed all six tests after adding
wrong-chain/receipt and bounded-response cases and explicitly disabling HTTP retries.
Final workspace Clippy with warnings denied and formatting passed. Total current
test coverage: 58 tests. The live test uses an encrypted random wallet, signed
HTTP file and actual rubik-wallet subprocesses against a running node, then mines
and restarts before checking confirmation again. Unix 0600 is asserted on Unix CI.
Password TTY echo suppression and Windows directory ACLs were not UI-automated;
zeroization is not a memory-forensics guarantee. No production wallet was created.
## Timed RubikCoin fork choice — 2026-11-14

The network suite includes a two-node TCP/Noise test combining RubikCoin issuance
with `epoch_60_v1`. Both branches start at 4-bit difficulty. A 110-block branch
with 120-second spacing accumulates work `60*16 + 50*8 = 1360`; a 105-block branch
with 30-second spacing accumulates `60*16 + 45*32 = 2400`. On connection, the taller
node adopts the shorter, heavier branch across multiple synchronization batches.

Assertions cover tip, decreased height, exact cumulative work, next target/work,
last timestamp, removal of the losing miner's matured and locked rewards, and
the winner's available balance. Reopening both databases reproduces the complete
winning ledger, including timing state and issuance. A restarted actor reports
the winning target and work 32, not the initial work 16. Historical timestamps
keep this deterministic; future-clock admission and concurrent live mining are
separate scenarios. Existing Rust CI runs the test without additional setup.
All eight network scenarios passed on Windows in 14.54 seconds; Clippy for the
network test target passed with warnings denied.

## RubikCoin competing branches — 2026-11-14

The network suite now includes a fixed-difficulty RubikCoin reorganization across
real loopback TCP/Noise. Two databases share 101 mined blocks, then diverge for
110 and 135 blocks with different miners and conflicting nonce-0 spends. On
connection, the weaker node adopts the greater-work branch across multiple sync
batches. Assertions verify that the orphan recipient and miner lose their branch
balances, including already-matured subsidy and fees; the conflicting orphan is
not requeued; and the winning recipient and sender nonce are correct.

After shutdown and database replay, both full ledgers match the independently
constructed winning branch. Canonical transaction indexes exclude the orphan and
include the winner; exact sender/miner balances, total issuance and locked rewards
are checked. All seven network tests and Clippy for this target pass on Windows.
An initial concurrent suite run hit three wall-clock timeouts. Scenarios now
share an asynchronous test lock to prevent their fsync-heavy databases from
competing; nodes within each scenario still run concurrently. The complete suite
then passed in 11.75 seconds without changing network deadlines.
The existing Rust CI workflow runs this suite. Branches are constructed before
connection; this is not a simulation of two machines continuously mining during
a live network partition, nor a test of timed variable-difficulty fork choice.

## RubikCoin P2P recovery — 2026-11-13

`cargo test --locked -p rubik-node --test network` passes all six scenarios on
Windows. The RubikCoin case uses two node actors with real loopback TCP/Noise
connections and separate databases. The observer synchronizes at height 35,
stops, and misses more than one synchronization batch while the miner passes
reward maturity. Restarting the observer restores matching tip, height,
chainwork, state commitment and available balance. A signed spend submitted to
the recovered observer reaches the miner through P2P and becomes confirmed.
After both nodes stop, reopening both databases yields identical complete ledgers,
including issuance and pending rewards; the sender balance accounts for amount
and fee exactly. The test runs under the existing Rust CI workflow.

Clippy for this test target passes with warnings denied. This covers offline-node
recovery on fixed-difficulty RubikCoin, not a live partition with competing
branches, separate machines, or timed consensus.

## RubikCoin stack verification — 2026-11-13

From `explorer/`, `npm run test:coin` builds the node, CLI wallet and production
website, then checks an isolated single-node RubikCoin stack. The check verifies
shared genesis across explorer, mining and wallet APIs; HTTP responses for all
three pages; unauthorized mining rejection; explicit start/stop; a mined reward
visible as locked in the wallet; rejection of spending before maturity; exact
available/locked balances after height 101; preparation, signing and submission of
a 1.25 RubikCoin fixture transfer with a one-atom fee; idempotent resubmission;
confirmed history and recipient balance; and unchanged state after a node restart.
Signing uses only the published fixture seed in a fresh check database. It never
loads the user's local wallet or changes `target/rubikcoin-local/`.
The node and web processes stop after the check. Data/logs remain in
`target/rubikcoin-check-*`. `-- --skip-build` uses already-built artifacts.

Build and live checks passed on Windows. Ports 3000, 41021 and 42021 were released
after completion. This launcher check uses HTTP assertions, not browser interaction;
the separate Playwright suites cover the interfaces. It does not test public-network
operation or timed consensus (the local preset uses fixed difficulty).
The Explorer CI workflow now runs this check after the legacy live check. Local
success does not establish the outcome of the remote GitHub Actions run.

## Process-local CPU measurements

Node unit tests check actual nonce-search counts, exhaustion at the nonce limit,
pause/resume timing and exclusion of imported blocks. The HTTP control test checks
that pause freezes attempts, average rate, enabled time and locally found blocks,
while uptime continues. `npm run test:coin -- --skip-build` checks the same values
through the Next.js proxy and confirms zeroed process counters after restart while
chain balances and confirmed transfers survive.

`tests/e2e/network.spec.ts` uses explicitly mocked measurements above JavaScript's
safe integer range to check exact rendering, start/stop, loss of connection,
older-node compatibility, desktop/mobile overflow and axe checks of the control
section. These screenshots are synthetic test data, not measured CPU performance.
Unit parsing tests reject malformed decimal strings and inconsistent rates.

Next.js was updated from 16.4.3 to 16.4.6 after its security notice blocked build
and dev startup. The lockfile contains the matching env/SWC packages. Local npm
audit reports zero known advisories after the update; this is dependency evidence,
not a complete security audit or proof of public-network readiness.

## External worker jobs

The node suite covers bounded leases, exact header/hash vectors, capability and
Origin checks, invalid/out-of-range proofs, duplicate solutions, cancellation,
Stop/resume, canonical branch replacement and restart. The independent Node.js
reference checks the same legacy/timed vectors. `node scripts/check-worker.mjs`
starts isolated nodes and verifies actual worker solutions and locked RubikCoin
rewards for both header formats. `npm run test:worker -- --skip-build` exercises
the production website proxy, external mining through maturity, a signed transfer,
pause and node database restart. The worker is stopped before the deliberate
restart; automatic client reconnect is not claimed. `test:coin` checks built-in
CPU behavior separately. The launcher check also passes an intentionally wrong
inherited `RUBIK_WORKER_URL` to verify that its child connects to the stack's own
node. The Explorer CI workflow includes these worker checks.

The browser network suite checks Start/Stop in external mode and that built-in
CPU settings/measurements are not displayed as external-worker measurements.

`node scripts/check-worker-load.mjs [--seconds 1..600]` runs an isolated
fixed-difficulty RubikCoin node on a dynamic loopback port. It checks eight
concurrent job requests against the four-lease cap, non-overlapping ranges,
cancelled/expired proof rejection (including a real ten-second lease expiry),
and eight rounds of duplicate submissions and races with Stop. Four, then eight
separate worker processes mine for the selected duration (default ten seconds
each), with HTTP status reads during load. After acknowledged Stop, the tip and
accepted counter must remain frozen. Accepted worker receipts must equal the
canonical height increase; every client stays alive, but wins are not guaranteed
for every client. The test restarts the node with outstanding proofs, checks
persistence and rejection of old leases, then explicitly starts four new workers.
It does not test automatic reconnect. All child processes are owned by the check
and stopped on completion or interruption; fixture databases stay under ignored
`target/worker-check-*`.

The Node.js unit suite additionally delays a lease check past expiry, aborts
during a check, and drops a solution response. These ensure no subsequent hash
batch starts after observed cancellation/expiry and an ambiguous submission
reports its block ID without automatic retry or capability disclosure.

The 2026-12-01 local 20-second-per-cohort run passed with 37, 110 and 42 accepted blocks
respectively. These are single-machine fixture results, not hashrate measurements.
The default-duration load check is included in CI; longer endurance, multi-host
stress and real GPU measurements remain.

## Partition recovery of a valid nonce sequence

Run the test with:

```sh
cargo test --locked -p rubik-node --lib partition_requeues_nonce_sequence_and_matures_fees_on_new_branch
```

The test starts two real TCP/Noise node actors, with independent test-only clocks
and a TCP gate. A prepared 101-block common prefix supplies matured RubikCoin;
there are no genesis allocations. While disconnected, miner A confirms sender
nonces 0 and 1 in separate blocks at heights 102 and 103. Miner B builds a heavier
empty branch through height 104.

Restoring only the transport must roll back both payments and return them to A's
mempool in nonce order. Ordinary peer exchange must then deliver both payments
to B, without another submission, block import or actor restart. Query results
must change from confirmed to pending, without stale heights or confirmations;
the recipients' balances and sender nonce must roll back. A's old blocks remain
readable by hash with `canonical: false`.

B mines both transactions in height 105, even though nonce 1 pays a higher fee.
Both nodes must report their new canonical block and exactly one confirmation.
Live mining then crosses retargets at 120 and 180. At 204, the eight atomic fee
units remain locked; at 205, they become spendable on B's address. A receives no
canonical reward or fee for its orphan blocks. The final chain has work 45,760,
sender nonce 2 and exactly one payment to each recipient. Supply conservation,
the full expected ledger, transaction indexes and confirmation counts are checked
again when databases reopen and actors restart.

This complements the conflicting-spend tests: valid disconnected transactions
are requeued, whereas a nonce already spent on the winning branch is discarded.
The clocks pace deterministic blocks without changing OS time. Both miners stay
enabled during recovery, but fixed clock readings prevent uncontrolled extra
blocks. This is a bounded single-process, two-actor test with real loopback
transport, not a real-time endurance or multi-host test. Expected blocks use Rust
consensus code; the separate JavaScript soak model provides independent replay.

On 2026-12-11 this scenario passed locally on Windows in 8.60 seconds, including
live reconnection, both payment confirmations, fee maturity at height 205 and
reopening both databases. No production consensus or API code changed.
The full `cargo test --locked -p rubik-node` suite passed all 53 tests, including
the existing conflicting-spend partitions and three-process synchronization.
`cargo fmt --all -- --check` and workspace/all-target Clippy with warnings denied
also passed. These are local Windows results, not a claim about remote CI.

## Repeated partitions with payments on both branches

```sh
cargo test --locked -p rubik-node --lib repeated_partitions_merge_pending_sequences_without_duplicate_rewards
```

This two-actor TCP/Noise scenario repeats disconnection and automatic reconnection
three times, alternating the winning miner. A prepared 119-block prefix funds two
senders through matured rewards; all subsequent blocks are mined by live actors.
The first partition crosses the retarget at height 120.

Each cycle sends two sequential payments into the losing branch and leaves its
third nonce pending. The winning branch includes two payments from the other
sender and gains a work lead. On reconnection, the losing node must merge its
pending successor with both disconnected transactions and relay the entire
three-nonce sequence to the winning miner. The winning miner confirms the batch;
a further payment is relayed and mined by the opposite node before the next cut.
Already canonical payments retain the correct block and confirmation counts
through every cycle. Recovered payments must have pending status without stale
block/confirmation data before reconfirmation.

The resulting height-134 chain contains 18 payments; six superseded blocks remain
noncanonical. After mining to height 234, all 81 atomic fee units must be spendable:
34 on miner A and 47 on miner B. Their matured subsidies must be exactly six and
nine blocks respectively; the final 100 block rewards are still locked. Both
senders must have nonce 9 and the recipient must hold exactly 27,072 atomic units.
These explicit balances detect duplicate or orphan fee credits independently of
the Rust-generated expected ledger. The test also checks work 75,456, issuance
conservation, canonical transaction indexes, replay and actor restart.

On 2026-12-11 the focused scenario passed locally on Windows in 13.93 seconds.
The full node suite passed all 54 tests. Formatting and workspace/all-target
Clippy with warnings denied also passed; remote CI was not inspected in this run.
It is a bounded sequence of paced payments, with test-only clocks and real
loopback transport. It does not measure sustained throughput or resource bounds,
and does not simulate arbitrary packet loss, power failure or multiple hosts.

## Live RubikCoin partition and reconnection

The network scenario
`live_partition_reconnects_miners_and_rolls_back_conflicting_spend` starts two
fixed-difficulty RubikCoin node actors with separate databases. A test-only TCP
proxy forwards their encrypted Noise connection. It drops existing sockets and
rejects new dials during the partition; neither node is stopped. mDNS is disabled
and the proxy is the only bootstrap route.

The common prefix is mined live through reward maturity. During disconnection,
both miners extend distinct branches containing conflicting spends of the same
nonce. The test checks zero peers, independent progress and separate recipient
balances. It restores the proxy while both miners are still enabled, waits for
automatic reconnection and adoption of the greater-work branch, then pauses both
miners to check their settled tip, state root, chainwork and empty mempools.
Either miner may win while they remain enabled; the live check requires agreement
on exactly one spend, and settled work must reach both isolated branches' work.
The losing transfer must disappear from balances and the canonical transaction
index. Reopening both databases must reproduce identical ledgers, minted supply
and available-plus-locked conservation.

This is one bounded loopback partition with live CPU mining on fixed difficulty.
It does not test timed retargeting under partition, multiple hosts, arbitrary
packet loss, hostile peers or sustained churn. The existing Rust CI runs it with
the network suite; no proxy or fault-injection API is added to the production node.

On 2026-12-06, the isolated scenario passed in 9.66 seconds on Windows. The full
network suite then passed all nine scenarios in 25.38 seconds. Clippy for the
network target with warnings denied, workspace formatting and diff checks passed.
These are local results; they do not establish the outcome of remote CI.

## Timed workers and retarget boundaries

`clock_network_tests::partition_clock_rollbacks_and_opposite_retargets_choose_shorter_heavier_fork`
combines a real TCP/Noise partition with independent clock rollbacks and opposite
retarget directions. Only the shared 59-block prefix is prepared. The second node
receives it with mining paused; both miners remain enabled from that point through
partition, recovery and reconnection. A TCP gate drops existing streams and new
dials, then restores ordinary bootstrap synchronization.

Both clocks first roll back below the common parent. After recovery, live block
60 closes one epoch at 3599 seconds and the other at 3601 seconds. Independent
integer arithmetic checks each target and work: the harder branch has height 76
and work 1216, while the easier branch has height 77 and work 1215. Both clocks
roll back again before reconnecting, preventing further mining but permitting
the peer blocks under the existing future bound. The longer branch must lose.

The former losing miner then mines on the winning target at a timestamp earlier
than its own orphan tip. Both databases must replay to height 77, work 1232 and
identical reward commitments. Its 18 orphan rewards disappear from canonical
balances, its new reward remains, and its orphan branch remains stored. Process
mining counters deliberately still include orphan blocks. Both actors also
restart with clocks below their canonical parent and wait without hashing.

This is one bounded scenario in one process with two live actors. It exercises
one retarget per fork, all rewards still locked, and timestamps within the future
admission limit at reconnection. It does not establish sustained operation over
multiple epochs, WAN behavior or reward maturity during this combined scenario.

On 2026-12-07, the combined scenario passed locally on Windows in isolation
(7.15 seconds) and in the full node suite. `cargo test --locked -p rubik-node`
passed all 52 tests; the existing 11-scenario network suite took 65.48 seconds,
and the separate three-process check took 10.51 seconds. Workspace/all-target
Clippy with warnings denied, formatting and diff checks passed. These are local
results, not a remote CI or public-network deployment report.

`clock_network_tests::independent_clock_jumps_recover_live_peers_without_restart`
runs two node actors over real loopback TCP/Noise with separate, externally
steered test clocks. Both start from genesis; the source mines at time 2000 while
the observer at 1000 rejects the block without storing it or hashing. The observer
then advances to 1880 and catches up at the exact `+120` boundary through normal
bootstrap retries after the temporary peer ban. Its mining is paused during this
first catch-up to avoid creating a competing branch while disconnected.

After catch-up, both miners stay enabled. Each mines two blocks in total; each
also rolls back below its parent timestamp, waits without hashing, and still
receives the other's admissible block at `+120`. Recovery needs no restart,
explicit import or manual dial. Checks compare tips, state roots, work and mining
counters against an independently constructed expected ledger. Both persisted
databases replay with identical locked rewards, and both actors restart at a
clock earlier than genesis without changing history or hashing.

Only unit-test builds contain the shared clock override. Production still reads
system time and exposes no clock setting. This is a bounded four-block scenario
inside one process, not separate machines, sustained skew, a retarget or a
partition combined with clock jumps. Peer bans use real monotonic time, so the
scenario normally takes over 30 seconds.

On 2026-12-07, the new scenario passed on Windows in isolation (35.13 seconds)
and in the full node suite (34.38 seconds). `cargo test --locked -p rubik-node`
passed all 51 tests, including 11 network scenarios and the three-process test.
Workspace/all-target Clippy with warnings denied, formatting and diff checks
also passed locally. This does not report remote CI results.

Four deterministic node unit tests in `clock_tests` use per-node scripted
wall-clock readings. The override is compiled only for unit tests, with no global
clock state, environment setting or production API. They cover forward/backward
candidate timestamps and nonce reset, waiting without hashing when time is at or
behind the parent, exact future-admission boundaries, retry and persisted history.

The tests reproduced two issues: a rollback between CPU search and admission
propagated a fatal mining error, and an external job check still reported work as
valid even though its proof would fail the current future-time limit. The CPU now
discards such a solution without incrementing found blocks; job checks return a
conflict. Tests also verify recovery, accepted counters, cancellation and monotonic
lease expiry independent of wall-clock jumps. No OS time is changed. These are
node-method tests, not a simulation of independent clocks across live P2P nodes.

On 2026-12-07, all four scripted-clock tests passed after reproducing and fixing
the two failures above. The full node suite passed 50 tests, including all 11
network scenarios (65.70 seconds) and the three-process check (10.52 seconds).
Workspace/all-target Clippy with warnings denied, formatting and diff checks
passed locally on Windows. Remote CI results are not implied.

The live TCP/Noise test
`future_peer_blocks_wait_for_admission_then_sync_across_retarget` serves a prepared
61-block timed RubikCoin history from a peer. Blocks through 59 are in the past;
block 60 is 135 seconds ahead at setup, and block 61 follows one second later.
The observer must reject the response at the future block while keeping the valid
prefix, its old target, accumulated work and reward commitment. It must not advance
before the local `now + 120` cutoff. After time advances, ordinary bootstrap/sync
retries must fetch both remaining blocks without restarting either actor.

The test checks the fractional target from an elapsed epoch of 3735 seconds,
old-target work for block 60, new-target work for block 61, locked issuance and
replay/restart of both nodes. Rejection currently triggers the normal temporary
peer ban, so recovery can lag the admission cutoff. The fixture bypasses live
admission only when constructing the source database; no OS clock is changed.
This tests a peer reporting future timestamps, not two independently controlled
system clocks or backward/forward clock jumps. Exact `+120`/`+121` boundary
semantics are additionally covered by deterministic core tests.

This scenario initially failed on Windows: after disconnecting the future peer,
repeated dials failed with OS error 10048 (`AddrInUse`) because they reused the
listening port. Bootstrap and mDNS dials now request a fresh ephemeral port. The
listener and protocol admission rules are unchanged; no NAT hole punching is
implemented or claimed.

On 2026-12-06, the repaired future-peer scenario passed on Windows in 32.08
seconds. The full `cargo test --locked -p rubik-node` run passed all 46 tests,
including 11 network scenarios (65.42 seconds) and the three-process check.
Workspace/all-target Clippy with warnings denied, formatting and diff checks
passed. These are local results, not remote CI results.

`timed_partition_crosses_retarget_and_recovers_during_live_mining` reuses the TCP
gate with timed RubikCoin. A prepared common prefix through height 119 provides
matured funds and the first retarget; it is synchronized over P2P before the link
is cut. Both isolated nodes then mine conflicting spends with actual wall-clock
timestamps across height 120. Work per block changes from 64 to 256 starting at
height 121; height 120 still contributes 64. The short fixture epochs exercise the
lower elapsed-time clamp, not normal 60-second block spacing.

One miner is briefly paused to give the other a three-block work lead, then
resumed before reconnection. Both miners are enabled when the gate opens. The
test checks adoption of the winning spend, orphan rollback, settled chainwork,
and exact targets. An independent calculation checks every canonical header's
target, proof, increasing timestamp, parent and accumulated work across both
retarget boundaries. Database replay and restarted actors must preserve the tip,
state root, target, timestamp and issuance. The fixed-difficulty variant also
checks actor restart. This is a bounded single-machine scenario; clock skew,
different retarget directions between live forks and sustained partitions remain
separate validation work.

On 2026-12-06, the timed partition scenario passed locally on Windows in 31.78
seconds. After adding an exact next-target assertion, the full network suite
passed all ten scenarios in 32.80 seconds. Targeted Clippy with warnings denied,
workspace formatting and diff checks passed. Remote CI results are not implied.

The TCP/Noise network regression also holds an external worker lease and a valid
solution on the 110-block branch before connecting the 105-block, heavier peer.
After P2P synchronization, both checking the old lease and submitting its valid
proof return HTTP 409. The assertion must finish before the old lease's deadline,
so natural expiry cannot hide missing reorganization invalidation. A fresh job
has height 106, the winning parent and its changed target. The same scenario
checks reward rollback and full database replay. Histories are constructed before
connection; this is not continuous mining during a live partition or a multi-host
test. On 2026-12-06, all eight network tests passed on Windows in 14.31 seconds;
targeted Clippy with warnings denied and workspace formatting also passed.

`cargo test --locked -p rubik-node --test mining_jobs` also covers concurrent
worker solutions at height 60 for both fast and slow histories. Exactly one
sibling is accepted, the boundary contributes old-target work, and height 61
requires the new target. An otherwise mined block with the old target is rejected
without revoking the valid job. Restart must preserve target/work and invalidate
old leases. A separate branch test replaces a 70-block branch with a heavier
65-block branch, rejects the old worker solution and issues work using the new
parent's target. An admissible future parent forces jobs to wait; Stop/Start
cannot fabricate a later timestamp to bypass that wait. Historical fixture
blocks are explicitly constructed; these tests do not simulate independent clocks.

`node scripts/check-worker-timed.mjs` starts four real CPU worker processes on a
fresh timed RubikCoin node and runs through height 62 using actual wall-clock
timestamps. It has a 180-second progress deadline and normally takes roughly a
minute or more. After Stop it reads every canonical block, reconciles worker
receipts, and uses an independent BigInt retarget/work calculation to check the
height-60/61 transition, parent continuity, increasing timestamps, PoW target
comparison and accumulated work. It checks locked issuance, then restarts the
node with an outstanding solution and accepts a fresh post-restart job at the
persisted target. This scenario is also in Explorer CI.

The local run crossed from work 16 to 64 and reached height 62 with cumulative
work 1088; all four workers contributed accepted blocks. This is one local
correctness run, not evidence of network-wide clock safety or GPU performance.
Partition, adversarial clock/retarget simulations, longer endurance and independent
review are still required before a public-network policy is selected.

## Experimental CUDA prototype

On Windows with an RTX 3050, `node scripts/check-cuda-hash.mjs` compared every
GPU digest from two 65,536-nonce batches and boundary/vector cases with CPU
SHA-256. `node scripts/check-cuda-worker.mjs` verified Stop during GPU work and
the node's acceptance and locked reward for both header formats. Build commands,
hardware assumptions and limitations are in [CUDA prototype](cuda-prototype.md).
These hardware checks are local and are not part of hosted CI.
`npm run test:gpu -- --skip-build` from `explorer/` additionally starts the local
stack in an isolated fixture directory, clicks Start/Stop/Start in Chromium,
checks GPU worker receipts and verifies that the tip and accepted count remain
frozen while paused. Commands are delayed by 300 ms, and the test waits for the
matching POST acknowledgement before checking the result. The launcher compiles
and validates CUDA before startup.

`node --test scripts/tests/*.test.mjs` also verifies that an offline child process
does not receive the mining control token, including mixed-case environment keys,
while preserving the parent worker's environment. This check runs without CUDA
and is included in Explorer CI.

The same suite tests the CUDA worker wrapper without NVIDIA hardware: it uses
CPU-generated digests for both header formats, rejects corrupt output and starts
real disposable subprocesses to verify termination on Stop, lease expiry, caller
abort and lease-check failure. It also checks cancellation of a pending HTTP lease
request and cleanup of polling after completion. GPU hash correctness still needs
the separate hardware checks above.

The local GPU panel check now also exercises process heartbeat, stale UI state,
unexpected worker termination, automatic node pause and rejection of Start after
failure. It verifies local-only access, desktop/mobile overflow and accessibility
of the control region. The CPU stack check covers worker exit and blocked restart
without requiring NVIDIA hardware. Parser tests cover missing, oversized,
malformed, future-dated and wrong-node snapshots; IPC tests reject arbitrary error
text and prevent late messages from reviving terminal status.
