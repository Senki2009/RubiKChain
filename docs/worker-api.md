# External worker protocol (experimental v1)

The node owns the candidate block, transactions, target and configured reward
address. A worker receives exact header bytes and may submit only a nonce. This
is a local job protocol, not Stratum or a mining pool. An optional
[Windows/NVIDIA CUDA prototype](cuda-prototype.md) uses the same protocol.

## Start the complete local stack

From `explorer/`:

```sh
npm run local:coin -- --external
```

For the experimental Windows/NVIDIA worker, use `npm run local:coin -- --gpu`
instead. The same panel starts/stops jobs; GPU selection happens when the stack
is launched. See [CUDA setup and browser check](cuda-prototype.md).

The launcher builds the node/site, starts one reference CPU worker, and shares an
ephemeral capability only through child-process environments. Mining starts
paused. Use Start/Stop on `/mining`; Stop invalidates all outstanding jobs and the
worker waits for new work. Ctrl+C stops the stack. Worker output is in
`target/rubikcoin-local/worker.log`. The launcher creates `worker-node.json` beside
the normal node config, using the same database and reward address. It does not
rewrite the normal CPU configuration. Run `npm run local:coin` to use built-in CPU
mining again. Backend selection does not change genesis or monetary policy.
The launcher pins `RUBIK_WORKER_URL` to its own node, overriding an inherited
worker URL. Standalone workers still use the explicitly configured URL.

For manual integration, set `mining_backend` to `external` in node configuration
(default `cpu`), enable mining, and supply the same `RUBIK_MINING_CONTROL_TOKEN`
to node and worker processes. Run `node scripts/cpu-worker.mjs [--once]` from the
root, with `RUBIK_WORKER_URL=http://127.0.0.1:42021`. The worker accepts only
loopback HTTP origins, never follows redirects, bounds responses to 8 KiB and
uses three-second request timeouts. Keep the capability out of URLs, source,
browser code and logs. The capability also authorizes local start/stop; it is
not a separately restricted permission for untrusted workers.

## Local launcher observations

For `local:coin --external` and `--gpu`, the worker reports its phase over the
launcher-owned IPC channel every second. The launcher atomically writes a small
snapshot to a new per-run file under the local data directory and configures the
Next.js server with `RUBIK_WORKER_STATUS_FILE`. No request can choose that path.
The snapshot is bound to the node origin. It contains only backend, phase, a fixed
error code and update time; no raw exception, log text or operator token is exposed.

`GET /api/mining/worker` is a website endpoint, not a Rust node endpoint. It uses
the control endpoint's loopback Host/Origin checks, is disabled in demo mode and
without the control token, and responds with `Cache-Control: no-store`. The panel
polls every two seconds. Reports older than five seconds become `stale`; missing,
oversized, malformed, future-dated or wrong-node files become `unavailable`.
Recorded `failed`/`stopped` states remain terminal for that launcher session.

Unexpected worker exit pauses jobs. The website remains running to show the
failure; failure to confirm pause causes the launcher to stop its node. Start
requests for a managed worker are rejected until a current report says waiting,
computing or submitting. Restart the launcher explicitly after inspecting its log.
This monitors one trusted local process, not GPU utilization, hashrate, remote
workers or pool membership. Standalone workers have no launcher observations.

## HTTP contract

All routes require `Authorization: Bearer <64-hex-token>` and an enabled operator
API. Existing loopback binding, Origin checks, 4-KiB request limit, 32 concurrent
requests, 120 requests/second and five-second handler timeout remain in effect.
No website or phone proxy exposes these routes.

| Route | Body / result |
| --- | --- |
| `POST /v1/mining/jobs` | `{}` creates a lease |
| `GET /v1/mining/jobs/{job_id}` | Checks the lease and returns its remaining time |
| `DELETE /v1/mining/jobs/{job_id}` | Cancels the lease; returns `{"cancelled":true}` |
| `POST /v1/mining/solutions` | `{"job_id":"<64-hex>","nonce":"<u64 decimal>"}` |

Unknown body fields are rejected. Statuses: 401 missing/wrong capability; 403
disabled capability or denied Origin; 400 malformed nonce, out-of-range nonce or
invalid PoW; 422 invalid JSON shape; 409 unavailable external mode, paused mining,
unknown/expired/cancelled/consumed job, stale parent, a timed-chain clock wait or a
job timestamp now more than 120 seconds ahead after a clock rollback;
429 occupied job slots or request limits; 503 actor unavailable. A timeout or
connection loss during submission has an unknown outcome: inspect the computed
block ID instead of assuming rejection. The reference client exits on transport
failure and does not resubmit a solution automatically. If a submission response
is lost or inconsistent, the error includes the computed block ID and height;
check `GET /v1/blocks/{block_id}` and the current canonical chain before restarting.

A job contains:

| Field | Meaning |
| --- | --- |
| `version`, `algorithm` | JSON integer `1`, string `sha256` (single SHA-256) |
| `job_id` | Opaque process-local 64-hex ID; invalid across restart |
| `parent`, `miner`, `target` | 64-hex values; target compared as unsigned big-endian bytes |
| `height` | Exact decimal string |
| `header_hex` | Exact consensus header bytes, including domain prefix |
| `nonce_offset` | JSON integer byte offset of the eight-byte little-endian nonce |
| `nonce_start`, `nonce_end` | Inclusive assigned u64 range, decimal strings |
| `expires_in_ms` | Remaining monotonic lease time, decimal string; at most 10,000 |

Headers have 206 bytes in legacy format (nonce offset 198) and 220 bytes with
timestamps (offset 204; timestamp follows the nonce). Replace only those eight
nonce bytes. SHA-256 of the entire header must be lexicographically <= target.
Canonical fixed header/hash vectors are checked independently in Rust and Node.js.

At most four leases exist per node; each assigns 65,536 nonces. Ranges are
disjoint until invalidation. Cancelled/expired ranges are not reused within that
allocation cycle. Any canonical tip change, accepted solution, Stop or restart
invalidates outstanding work. Pending transaction arrivals do not revoke an
otherwise valid template; new jobs can include them. Built-in mining is disabled
in external mode. The node checks range, proof, parent, timestamp, commitments,
transactions and state through its normal consensus/storage path before replying
`{"accepted":true,"block_id":"<hash>","height":"<decimal>"}`.

Node telemetry counts only built-in search attempts. `external_blocks_accepted`
in protected mining status counts accepted worker blocks since process start,
including blocks later removed by a reorganization; it is not a reward total.
The reference client reports per-job attempts and elapsed milliseconds, polls
lease validity at most every 250 ms during search, yields every 1,024 attempts,
and waits 100 ms between jobs. Cancellation stops acceptance immediately at the
actor; a worker may still execute a small batch before observing it.
The client rechecks its abort signal and lease deadline after asynchronous waits.
The four shared leases have no per-client fairness guarantee; more workers do
not imply equal accepted-block counts or proportional rewards.

## Checks and limitations

Timed job checks revalidate the future-time bound against the current wall clock.
A rollback can temporarily make a previously issued job unacceptable; it does not
extend its original monotonic lease. The same proof can become admissible again
only while that lease is still valid. Cancellation remains possible during the
clock wait. Local workers treat a failed check as a reason to stop that work and
request a fresh job; no automatic resubmission of an ambiguous solution is added.


```sh
cargo test --locked -p rubik-node
cargo build --locked -p rubik-node
node --test scripts/tests/cpu-worker.test.mjs
node scripts/check-worker.mjs
node scripts/check-worker-load.mjs
# Longer local run: three worker cohorts, 60 seconds each, plus protocol checks.
node scripts/check-worker-load.mjs --seconds 60
# Four real workers through the timed height-60/61 retarget; allow up to 3 minutes.
node scripts/check-worker-timed.mjs
cd explorer
npm run test:worker -- --skip-build
```

The checks cover both header formats and RubikCoin reward maturity and transfers.
The load check uses disposable fixed-difficulty nodes, dynamic loopback ports,
four and eight separate reference-worker processes, real lease expiry, duplicate
submission/Stop races, and fresh workers after database restart. It reports
accepted blocks per worker and reconciles receipts with canonical height growth.
`--seconds` accepts 1..600 (default 10) per cohort: four workers, eight workers,
then four workers after restart. This is local correctness evidence, not an
optimized hardware benchmark or a guarantee of long-running/multi-host stability.
The timed check crosses a full epoch with four real processes, independently
checks target/work arithmetic, locked issuance and restoration after restart.
Rust HTTP scenarios additionally cover both retarget directions, heavier-branch
job invalidation and waiting for a parent timestamp ahead of the local clock.
There is no remote-worker authentication, worker identity/accounting, share
difficulty or pool payout mechanism. GPU support is experimental and separate
from the default launcher; see its specific hardware and validation limits.
