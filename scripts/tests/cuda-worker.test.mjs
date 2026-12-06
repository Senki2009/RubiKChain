import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createCudaSearch } from '../cuda-worker.mjs';

function fixture(timed = false, target = 'ff'.repeat(32)) {
  const domain = Buffer.from(timed ? 'rubik/block/timed/v1' : 'rubik/block/v1');
  const header = Buffer.alloc(timed ? 220 : 206), offset = domain.length + 184;
  domain.copy(header);
  header.writeBigUInt64LE(1n, domain.length + 8);
  Buffer.from(target, 'hex').copy(header, offset - 32);
  return { version: 1, algorithm: 'sha256', job_id: 'ab'.repeat(32),
    parent: '00'.repeat(32), miner: '00'.repeat(32), height: '1', target,
    header_hex: header.toString('hex'), nonce_offset: offset,
    nonce_start: '0', nonce_end: '1', expires_in_ms: '10000' };
}

async function cpuDigests(_runner, args) {
  const header = Buffer.from(args[1], 'hex'), offset = header.length === 206 ? 198 : 204;
  let stdout = '';
  for (let i = 0; i < Number(args[3]); i++) {
    header.writeBigUInt64LE(BigInt(args[2]) + BigInt(i), offset);
    stdout += createHash('sha256').update(header).digest('hex');
  }
  return { stdout };
}

test('CUDA wrapper verifies both header formats and rejects corrupt or malformed results', async () => {
  for (const timed of [false, true]) {
    const job = fixture(timed);
    const result = await createCudaSearch(cpuDigests)(job);
    assert.equal(result.nonce, '0');
    assert.equal(result.attempts, 2);
    assert.equal(result.block_id, createHash('sha256').update(Buffer.from(job.header_hex, 'hex')).digest('hex'));
    assert.deepEqual(await createCudaSearch(cpuDigests)(fixture(timed, '00'.repeat(32))), { attempts: 2, exhausted: true });
    await assert.rejects(createCudaSearch(async () => ({ stdout: '0'.repeat(128) }))(job), /CPU verification/);
    await assert.rejects(createCudaSearch(async () => ({ stdout: 'bad output' }))(job), /Invalid CUDA digest/);
  }
});

test('initial cancellation does not launch CUDA; cancellation after a full batch discards the candidate', async () => {
  const unused = createCudaSearch(async () => { throw Error('must not execute'); });
  assert.deepEqual(await unused(fixture(), async () => false), { attempts: 0, cancelled: true });
  assert.deepEqual(await unused(fixture(), undefined, AbortSignal.abort()), { attempts: 0, cancelled: true });
  let checks = 0;
  assert.deepEqual(await createCudaSearch(cpuDigests)(fixture(), async () => ++checks === 1), { attempts: 2, cancelled: true });
});

test('Stop, lease expiry, caller abort and status errors terminate an actual subprocess', { timeout: 15000 }, async t => {
  for (const reason of ['stop', 'expiry', 'abort', 'status error']) {
    await t.test(reason, async () => {
      let child, closed, checks = 0;
      const abort = new AbortController();
      const search = createCudaSearch((_runner, _args, options) => {
        const pending = promisify(execFile)(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options);
        child = pending.child;
        // Abort intentionally emits 'error'; still wait for OS process cleanup.
        closed = new Promise(resolve => child.once('close', resolve));
        // Abort after spawn to exercise interruption of a running operation.
        if (reason === 'abort') child.once('spawn', () => abort.abort());
        return pending;
      });
      const isCurrent = async () => {
        if (++checks === 1) return true;
        if (reason === 'status error') throw Error('node disconnected');
        return reason !== 'stop';
      };
      try {
        const pending = search({ ...fixture(), expires_in_ms: reason === 'expiry' ? '100' : '10000' }, isCurrent, abort.signal);
        if (reason === 'status error') await assert.rejects(pending, /CUDA lease check failed: node disconnected/);
        else assert.deepEqual(await pending, { attempts: null, cancelled: true });
        assert.ok(child?.pid);
        await closed;
        assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' });
        const count = checks;
        await delay(300);
        assert.equal(checks, count, 'lease polling must stop with the computation');
      } finally {
        child?.kill('SIGKILL');
        await closed;
      }
    });
  }
});

test('genuine computation failure remains an error and cancels polling', async () => {
  let checks = 0;
  await assert.rejects(createCudaSearch(async () => { throw Error('device failure'); })(fixture(), async () => {
    checks++; return true;
  }), /CUDA computation failed: device failure/);
  await delay(300);
  assert.equal(checks, 1);
});

test('finishing computation aborts an in-flight lease request', async () => {
  let started, requestAborted = false;
  const checking = new Promise(resolve => { started = resolve; });
  let checks = 0;
  const result = await createCudaSearch(async (...args) => {
    await checking;
    return cpuDigests(...args);
  })(fixture(), async signal => {
    if (++checks !== 2) return true;
    started();
    try { await delay(10000, undefined, { signal }); }
    catch (error) { requestAborted = signal.aborted; throw error; }
    return true;
  });
  assert.equal(result.nonce, '0');
  assert.equal(requestAborted, true);
});
