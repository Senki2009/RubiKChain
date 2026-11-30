// Real wall-clock workers across epoch_60_v1; isolated test coins and loopback only.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { search } from './cpu-worker.mjs';
import { root, workerFixture, trackedProcess, request } from './lib/worker-fixture.mjs';

const fixture = workerFixture({timed:true, mining:false});
let node = await fixture.start();
const workers = [], receipts = new Map();
let duplicateReceipt = false;
const call = (path, method, body) => request(node.origin, fixture.token, path, method, body);
async function ok(path, method, body) {
  const reply = await call(path, method, body);
  assert.equal(reply.status, 200, `${path}: ${JSON.stringify(reply.body)}`);
  return reply.body;
}
const control = enabled => ok('/v1/mining', 'POST', {enabled});
const status = () => ok('/v1/status');
const target = q => ((q << 192n) - 1n).toString(16).padStart(64, '0');
async function issue() {
  const deadline = performance.now() + 10000;
  while (performance.now() < deadline) {
    const reply = await call('/v1/mining/jobs', 'POST', {});
    if (reply.status === 200) return reply.body;
    assert.equal(reply.status, 409); // Parent may still be in the current second.
    await delay(100);
  }
  throw Error('Timed job did not become available');
}

try {
  const initial = await status();
  assert.equal(initial.difficulty_policy, 'epoch_60_v1');
  assert.equal(initial.height, '0');
  for (let i = 0; i < 4; i++) {
    workers.push(trackedProcess(process.execPath, [resolve(root,'scripts/cpu-worker.mjs')], {
      ...process.env, RUBIK_WORKER_URL:node.origin, RUBIK_MINING_CONTROL_TOKEN:fixture.token,
    }, line => {
      let result;
      try { result = JSON.parse(line); } catch { return; }
      if (result.accepted === true) {
        if (receipts.has(result.block_id)) duplicateReceipt = true;
        receipts.set(result.block_id, i);
      }
    }));
  }
  await control(true);
  const deadline = performance.now() + 180000;
  let milestone = 0;
  while (true) {
    assert.ok(!node.ended, 'Node exited');
    for (const worker of workers) assert.ok(!worker.ended, `Worker exited: ${worker.tail.join('\n')}`);
    const current = await status();
    if (Number(current.height) >= milestone + 15) {
      milestone = Number(current.height);
      console.log(`Timed worker progress: height ${current.height}, next work ${current.next_work}`);
    }
    if (BigInt(current.height) >= 62n) break;
    assert.ok(performance.now() < deadline, 'Timed workers did not cross the epoch within 180 seconds');
    await delay(200);
  }
  const paused = await control(false), frozen = await status();
  await delay(1200);
  assert.equal((await status()).tip, frozen.tip);
  assert.equal((await ok('/v1/mining')).external_blocks_accepted, paused.external_blocks_accepted);
  for (const worker of workers) assert.ok(!worker.ended, 'Worker exited before controlled shutdown');
  await Promise.all(workers.map(worker => worker.stop()));
  assert.equal(duplicateReceipt, false);
  assert.equal(BigInt(receipts.size), BigInt(frozen.height));
  assert.equal(paused.external_blocks_accepted, frozen.height);
  assert.equal(paused.telemetry.attempts, '0');

  // Independent BigInt model: the boundary block contributes OLD-target work.
  let q = 1n << BigInt(64 - fixture.spec.difficulty_bits), chainwork = 0n;
  let epochStart = BigInt(fixture.spec.timing.genesis_time), last = epochStart, parent = initial.tip;
  let boundary, next;
  for (let height = 1n; height <= BigInt(frozen.height); height++) {
    const block = await ok(`/v1/blocks/${height}`);
    const timestamp = BigInt(block.timestamp);
    assert.equal(block.height, height.toString());
    assert.equal(block.parent, parent);
    assert.equal(block.target, target(q));
    assert.ok(BigInt(`0x${block.id}`) <= BigInt(`0x${block.target}`));
    assert.ok(timestamp > last);
    assert.ok(receipts.has(block.id), 'Canonical block lacks worker acknowledgement');
    chainwork += (1n << 64n) / q;
    if (height % 60n === 0n) {
      const elapsed = timestamp - epochStart;
      const bounded = elapsed < 900n ? 900n : elapsed > 14400n ? 14400n : elapsed;
      q = q * bounded / 3600n;
      q = q < (1n << 40n) ? 1n << 40n : q > (1n << 63n) ? 1n << 63n : q;
      epochStart = timestamp;
    }
    if (height === 60n) boundary = block;
    if (height === 61n) next = block;
    parent = block.id; last = timestamp;
  }
  assert.equal(frozen.tip, parent);
  assert.equal(frozen.chainwork, chainwork.toString());
  assert.equal(frozen.next_target, target(q));
  assert.equal(frozen.next_work, ((1n << 64n) / q).toString());
  assert.equal(frozen.last_timestamp, last.toString());
  assert.equal(boundary.target, initial.next_target);
  assert.notEqual(next.target, boundary.target);
  const monetary = await ok('/v1/monetary');
  assert.equal(monetary.minted, (BigInt(frozen.height) * 1000000000n).toString());
  assert.equal(monetary.locked, monetary.minted); // Fewer than 100 blocks: none mature.

  // Restart while a solved job is outstanding; persisted target must win over genesis bits.
  await control(true);
  const old = await issue(), oldSolution = await search(old);
  assert.ok(oldSolution.nonce !== undefined);
  await node.stop(); node = await fixture.start();
  const restored = await status();
  for (const field of ['height','tip','chainwork','state_root','next_target','next_work','last_timestamp']) {
    assert.equal(restored[field], frozen[field], `Restart changed ${field}`);
  }
  assert.deepEqual(await ok('/v1/monetary'), monetary);
  assert.equal((await ok('/v1/mining')).external_blocks_accepted, '0');
  await control(true);
  assert.equal((await call('/v1/mining/solutions', 'POST', {job_id:old.job_id, nonce:oldSolution.nonce})).status, 409);
  const fresh = await issue();
  assert.notEqual(fresh.job_id, old.job_id);
  assert.equal(fresh.target, frozen.next_target);
  const solution = await search(fresh);
  assert.ok(solution.nonce !== undefined);
  const accepted = await ok('/v1/mining/solutions', 'POST', {job_id:fresh.job_id, nonce:solution.nonce});
  assert.equal(accepted.accepted, true); assert.equal(accepted.block_id, solution.block_id);
  assert.equal(BigInt((await status()).chainwork), chainwork + (1n << 64n) / q);
  await control(false);
  console.log(JSON.stringify({height:frozen.height, boundary_target:boundary.target, next_target:next.target,
    chainwork:frozen.chainwork, accepted_per_worker:workers.map((_, i) => [...receipts.values()].filter(owner => owner === i).length)}));
  console.log('TIMED WORKER CHECK PASSED: four processes, real timestamps, epoch boundary, exact targets/work, rewards, Stop and database restart.');
} finally { await Promise.all(workers.map(worker => worker.stop())); await node.stop(); }
