# Experimental NVIDIA CUDA worker

This is a correctness prototype for a local test node, tested on Windows x64 with
an NVIDIA GeForce RTX 3050, driver 610.88, CUDA Toolkit 12.8 and Node.js 22. It
uses the first CUDA device and compiles for compute capability 8.6; other devices,
drivers, operating systems and configurations have not been verified. The local
launcher can start this worker explicitly. There is no in-panel device selector,
pool, automatic reconnect, hardware tuning or optimized hashrate measurement.

## Start with the mining panel

With the CUDA runtime on PATH, run from `explorer/`:

```powershell
npm ci
npm run local:coin -- --gpu
```

The launcher builds the CUDA host, verifies the GPU against CPU hash vectors,
starts the node and GPU worker, and opens a paused stack. Open
`http://localhost:3000/mining` and use Start/Stop. Ctrl+C stops the stack. Worker
results are written to `target/rubikcoin-local/worker.log`. The panel separately
reports node job availability and the launched worker's heartbeat: waiting,
computing, submitting, stale or failed. This does not measure GPU hashrate or
hardware utilization. A worker failure pauses jobs and keeps the website available
to explain the failure; if pausing fails, the launcher stops the node. Restart the
launcher after checking the worker log; there is no automatic restart.
Choose the backend at launch: `--gpu` for CUDA, `--external` for a
separate CPU worker, or no flag for built-in CPU. To change it, stop and restart
the stack; switching devices from the page is not implemented.

For a disposable browser-driven test (requires Playwright Chromium, a built node
and website, and free local ports):

```powershell
npx playwright install chromium
npm run test:gpu -- --skip-build
```

This opens a real browser, presses Start, Stop, and Start again, waits for each
control acknowledgement, verifies GPU receipts and checks that the tip and
accepted count remain frozen while paused. Control requests are deliberately
delayed by 300 ms to exercise asynchronous button handling.
It also checks stale status, deliberately terminates the disposable worker,
verifies automatic pause and blocked restart, and checks desktop/mobile accessibility.
The check uses an isolated fixture database and does not open a user wallet.

## Build and check (PowerShell, repository root)

Install the NVIDIA driver and CUDA 12.8 runtime compilation libraries, and ensure
the CUDA `bin` directory containing `nvrtc64_120_0.dll` is on PATH. Windows .NET
Framework's C# compiler builds the small host program into ignored `target/`:

```powershell
New-Item -ItemType Directory -Force target | Out-Null
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /platform:x64 /optimize+ /out:target\cuda-hash.exe gpu\cuda\Runner.cs
node scripts/check-cuda-hash.mjs
cargo build --locked -p rubik-node
node scripts/check-cuda-worker.mjs
```

The first check compares every GPU digest in two 65,536-nonce ranges, plus fixed
consensus vectors and u64 boundary cases, with Node's CPU SHA-256. The second
uses isolated nodes, checks Stop during GPU computation and submits a real GPU
solution for both legacy and timed formats; it verifies the node's accepted count
and locked test reward. These checks need a working GPU and are not run by the
normal GitHub CI runners. Temporary chain data is under ignored `target/`.

For manual integration without the launcher, configure an external-mode node and share its
operator token as described in [worker API](worker-api.md). In the worker's
PowerShell process set `RUBIK_WORKER_URL` to that loopback node's HTTP origin and
`RUBIK_MINING_CONTROL_TOKEN` to the same capability, then run:

```powershell
node scripts/cuda-worker.mjs
```

`--once` runs one job. Start/Stop must be controlled on that same node. The
capability also controls mining, so only trusted local processes should receive
it. The CUDA child receives header bytes and the nonce range, not the capability
or wallet keys. The launcher also removes the capability from the C# compiler
and startup hash check; the standalone hash check filters it before spawning
the runner. The runner compiles its kernel at runtime for each job and copies
all hashes back; this is deliberately unoptimized. Its `attempts` field counts
the full GPU batch, including work done after another nonce may already have met
the target. An interrupted process reports `attempts: null` because its completed
hash count is unknown; cancellation before launch reports zero. Node CPU telemetry
does not include GPU attempts.

The client validates the node job, tests lease status before and after each GPU
batch, and checks it every 250 ms during computation (plus request latency).
Observed invalidation, local cancellation or lease expiry aborts the CUDA process.
A failed status check also aborts computation and reports an error. Pending checks
are cancelled when computation ends. This is not a hard real-time Stop guarantee.
The client independently recomputes the selected hash on the CPU before submitting.
Stop invalidates the job immediately on the node. The node remains the
authority for target, timestamp and proof validation. If a submission response is
lost, the existing worker protocol reports the block ID without retrying.

These local tests do not establish performance, cross-device correctness, public
network safety or pool readiness. The GPU kernel has not received an independent
security or correctness audit; continue using disposable test data.
