// Reference worker for the node's bounded loopback job protocol. No wallet keys.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { startWorkerReporting, workerError } from './lib/worker-monitor.mjs';

export function parseJob(job) {
  const decimal = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value) <= (1n << 64n) - 1n;
  const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (!job || job.version !== 1 || job.algorithm !== 'sha256' || !hex(job.job_id) || !hex(job.target)
      || !hex(job.parent) || !hex(job.miner) || !decimal(job.height)
      || !decimal(job.nonce_start) || !decimal(job.nonce_end) || !decimal(job.expires_in_ms)
      || typeof job.header_hex !== 'string' || !/^[0-9a-f]+$/.test(job.header_hex)) throw Error('Invalid job');
  const header = Buffer.from(job.header_hex, 'hex');
  const timed = header.length === 220;
  const domain = Buffer.from(timed ? 'rubik/block/timed/v1' : 'rubik/block/v1');
  const offset = domain.length + 8 + 8 + 32 + 32 + 8 + 32 + 32 + 32;
  const start = BigInt(job.nonce_start), end = BigInt(job.nonce_end), ttl = Number(job.expires_in_ms);
  if (header.length !== (timed ? 220 : 206) || !header.subarray(0, domain.length).equals(domain)
      || job.header_hex.length !== header.length * 2 || job.nonce_offset !== offset
      || start > end || end - start >= 65536n || ttl < 1 || ttl > 10000
      || header.readBigUInt64LE(offset) !== start
      || header.subarray(offset - 32, offset).toString('hex') !== job.target
      || header.readBigUInt64LE(domain.length + 8).toString() !== job.height
      || header.subarray(domain.length + 16, domain.length + 48).toString('hex') !== job.parent
      || header.subarray(domain.length + 48, domain.length + 80).toString('hex') !== job.miner) throw Error('Inconsistent job header');
  return { header, offset, start, end, ttl, target: Buffer.from(job.target, 'hex') };
}

export async function search(job, isCurrent = async () => true, signal) {
  const { header, offset, start, end, ttl, target } = parseJob(job);
  const deadline = performance.now() + ttl;
  let attempts = 0;
  for (let nonce = start; nonce <= end; nonce++) {
    if (attempts % 1024 === 0) {
      if (signal?.aborted || performance.now() >= deadline || !await isCurrent()) return { attempts, cancelled: true };
      // The status request/yield can outlive the lease or deliver cancellation.
      if (signal?.aborted || performance.now() >= deadline) return { attempts, cancelled: true };
      try { await delay(0, undefined, { signal }); }
      catch (error) { if (signal?.aborted) return { attempts, cancelled: true }; throw error; }
      if (signal?.aborted || performance.now() >= deadline) return { attempts, cancelled: true };
    }
    header.writeBigUInt64LE(nonce, offset);
    const id = createHash('sha256').update(header).digest();
    attempts++;
    if (Buffer.compare(id, target) <= 0) return { attempts, nonce: nonce.toString(), block_id: id.toString('hex') };
  }
  return { attempts, exhausted: true };
}

export async function runWorker({ origin, token, once = false, signal, searchJob = search, report = () => {} }) {
  const url = new URL(origin);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash
      || !/^[0-9a-fA-F]{64}$/.test(token ?? '')) throw Error('Use a loopback HTTP origin and a 64-hex control token');
  async function request(path, method = 'GET', body, requestSignal) {
    const response = await fetch(new URL(path, url), { method, redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([signal, requestSignal, AbortSignal.timeout(3000)].filter(Boolean)) });
    if (response.status === 409 || response.status === 429) { await response.body?.cancel(); return null; }
    if (!response.ok) { await response.body?.cancel(); throw Error(`Worker request failed: HTTP ${response.status}`); }
    const reader = response.body.getReader();
    let size = 0; const parts = [];
    while (true) { const { value, done } = await reader.read(); if (done) break;
      size += value.length; if (size > 8192) { await reader.cancel(); throw Error('Oversized worker response'); } parts.push(value); }
    return JSON.parse(Buffer.concat(parts).toString());
  }
  do {
    report('waiting');
    const job = await request('/v1/mining/jobs', 'POST', {});
    if (!job) { if (once) throw Error('No work available: enable external mining on the node'); await delay(1000, undefined, { signal }); continue; }
    parseJob(job);
    let lastCheck = -Infinity;
    const started = performance.now();
    try {
      report('computing');
      const result = await searchJob(job, async checkSignal => {
        if (performance.now() - lastCheck < 250) return true;
        const current = Boolean(await request(`/v1/mining/jobs/${job.job_id}`, 'GET', undefined, checkSignal));
        // An aborted request must not count as a successful recent lease check.
        lastCheck = performance.now();
        return current;
      }, signal);
      if (result.nonce !== undefined) {
        report('submitting');
        let accepted;
        try {
          accepted = await request('/v1/mining/solutions', 'POST', { job_id: job.job_id, nonce: result.nonce });
          if (accepted && (accepted.accepted !== true || accepted.block_id !== result.block_id || accepted.height !== job.height)) throw Error('Unexpected solution acknowledgement');
        } catch (error) {
          // A lost response does not prove rejection. Do not retry a possibly committed block.
          throw Error(`Solution outcome unconfirmed for block ${result.block_id} at height ${job.height}; inspect the node before restarting (${error.message})`);
        }
        console.log(JSON.stringify({ ...result, accepted: Boolean(accepted), elapsed_ms: Math.ceil(performance.now() - started) }));
      } else console.log(JSON.stringify(result));
    } finally {
      // Best effort. An interrupted/unreachable node expires the lease independently.
      if (!signal?.aborted) await request(`/v1/mining/jobs/${job.job_id}`, 'DELETE').catch(() => {});
    }
    report('waiting');
    if (!once) await delay(100, undefined, { signal });
  } while (!once && !signal?.aborted);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  process.once('SIGTERM', () => abort.abort());
  const reporting = startWorkerReporting();
  try {
    if (process.argv.slice(2).some(arg => arg !== '--once')) throw Error('Usage: node scripts/cpu-worker.mjs [--once]');
    await runWorker({ origin: process.env.RUBIK_WORKER_URL || 'http://127.0.0.1:42021',
      token: process.env.RUBIK_MINING_CONTROL_TOKEN, once: process.argv.includes('--once'), signal: abort.signal, report: reporting.report });
    reporting.report('stopped');
  } catch (error) { if (!abort.signal.aborted) { reporting.report('failed', workerError(error)); console.error(error.message); process.exitCode = 1; } }
  finally { reporting.close(); }
}
