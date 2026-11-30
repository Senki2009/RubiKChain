// Local concurrency/cancellation correctness checks, not a hardware benchmark.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseJob, search } from './cpu-worker.mjs';
import { root, workerFixture, trackedProcess, request } from './lib/worker-fixture.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--seconds' || !/^[1-9][0-9]*$/.test(args[1]))) {
  throw Error('Usage: node scripts/check-worker-load.mjs [--seconds 1..600]');
}
const seconds = args.length ? Number(args[1]) : 10;
assert.ok(seconds <= 600, 'Maximum duration per worker cohort is 600 seconds');
const fixture = workerFixture({mining:false});
let node = await fixture.start(), workers = [];
const seen = new Set();
const call = (path, method, body) => request(node.origin, fixture.token, path, method, body);
async function ok(path, method, body) {
  // Monitoring/control may share the global HTTP rate limit with eight workers.
  for (let retry = 0; retry < 10; retry++) {
    const reply = await call(path, method, body);
    if (reply.status === 429) { await delay(200); continue; }
    assert.equal(reply.status, 200, JSON.stringify(reply.body)); return reply.body;
  }
  throw Error(`Rate limit did not recover for ${path}`);
}
const control = enabled => ok('/v1/mining', 'POST', {enabled});
const status = () => ok('/v1/status');
const check = job => call(`/v1/mining/jobs/${job.job_id}`);
const submit = (job, solution) => call('/v1/mining/solutions', 'POST', {job_id:job.job_id, nonce:solution.nonce});
async function issue(count = 4, capacity = false) {
  const replies = await Promise.all(Array.from({length:count}, () => call('/v1/mining/jobs', 'POST', {})));
  assert.equal(replies.filter(reply => reply.status === 200).length, capacity ? 4 : count);
  assert.equal(replies.filter(reply => reply.status === 429).length, capacity ? count - 4 : 0);
  const jobs = replies.filter(reply => reply.status === 200).map(reply => reply.body);
  const ranges = jobs.map(job => {
    const parsed = parseJob(job);
    assert.ok(!seen.has(job.job_id), 'Job id reused'); seen.add(job.job_id);
    assert.equal(job.parent, jobs[0].parent);
    return parsed;
  }).sort((a, b) => a.start < b.start ? -1 : 1);
  for (let i = 1; i < ranges.length; i++) assert.ok(ranges[i].start > ranges[i-1].end, 'Overlapping nonce ranges');
  return jobs;
}
async function stale(jobs) {
  for (const reply of await Promise.all(jobs.map(check))) assert.equal(reply.status, 409);
}
async function stopWorkers() {
  await Promise.all(workers.map(worker => worker.stop())); workers = [];
}
function alive() {
  assert.ok(!node.ended, 'Node exited during load');
  for (const worker of workers) assert.ok(!worker.ended, `Worker exited (${worker.code}): ${worker.tail.join('\n')}`);
}
async function cohort(count) {
  const records = [];
  for (let i = 0; i < count; i++) {
    const record = {accepted:0, completed:0}; records.push(record);
    workers.push(trackedProcess(process.execPath, [resolve(root,'scripts/cpu-worker.mjs')], {
      ...process.env, RUBIK_WORKER_URL:node.origin, RUBIK_MINING_CONTROL_TOKEN:fixture.token,
    }, line => { try {
      const result = JSON.parse(line);
      if (Number.isInteger(result.attempts)) record.completed++;
      if (result.accepted === true) record.accepted++;
    } catch {} }));
  }
  const before = await status();
  const beforeMining = await ok('/v1/mining');
  await control(true);
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) { alive(); await status(); await delay(250); }
  const paused = await control(false), frozen = await status();
  // Existing searches, status polls and queued submissions must all settle safely.
  await delay(1200); alive();
  assert.equal((await status()).tip, frozen.tip);
  assert.equal((await ok('/v1/mining')).external_blocks_accepted, paused.external_blocks_accepted);
  assert.equal(paused.telemetry.attempts, '0');
  assert.ok(BigInt(frozen.height) > BigInt(before.height), 'No block progress');
  // PoW and the shared four-lease limit do not guarantee a win for each client.
  console.log(JSON.stringify({workers:count, seconds, blocks:(BigInt(frozen.height)-BigInt(before.height)).toString(),
    accepted_per_worker:records.map(record => record.accepted), completed_per_worker:records.map(record => record.completed)}));
  const total = records.reduce((sum, record) => sum + record.accepted, 0);
  assert.equal(BigInt(total), BigInt(frozen.height)-BigInt(before.height), 'Receipts and canonical blocks differ');
  assert.equal(BigInt(paused.external_blocks_accepted)-BigInt(beforeMining.external_blocks_accepted), BigInt(total), 'Node counter and receipts differ');
  await stopWorkers();
}

try {
  await control(true);
  const capped = await issue(8, true);
  const cancelled = capped[0], solved = await search(cancelled);
  assert.ok(solved.nonce !== undefined);
  await ok(`/v1/mining/jobs/${cancelled.job_id}`, 'DELETE');
  assert.equal((await submit(cancelled, solved)).status, 409);
  const replacement = (await issue(1))[0];
  const expiredSolution = await search(replacement);
  assert.ok(expiredSolution.nonce !== undefined);
  assert.ok(BigInt(replacement.nonce_start) >= 4n * 65536n, 'Cancelled range recycled');
  // Wall-clock expiry with real HTTP, including an abandoned client slot.
  await delay(10050);
  await stale([...capped, replacement]);
  assert.equal((await submit(replacement, expiredSolution)).status, 409);
  const afterExpiry = (await issue(1))[0];
  assert.ok(BigInt(afterExpiry.nonce_start) > BigInt(replacement.nonce_end), 'Expired range recycled');
  await control(false); await control(true); await stale([afterExpiry]);
  console.log('Capacity, disjoint ranges, cancellation and wall-clock expiry passed.');

  for (let round = 0; round < 8; round++) {
    const jobs = await issue();
    const solutions = await Promise.all(jobs.map(job => search(job)));
    assert.ok(solutions.every(solution => solution.nonce !== undefined));
    const before = await status();
    // All four jobs target the same parent; duplicates race the original submissions.
    const racing = Promise.all(jobs.flatMap((job, i) => [submit(job, solutions[i]), submit(job, solutions[i])]));
    if (round % 2) await control(false); // May race before or after the one valid commit.
    const receipts = await racing;
    const accepted = receipts.filter(reply => reply.status === 200);
    assert.ok(receipts.every(reply => reply.status === 200 || reply.status === 409));
    assert.ok(round % 2 ? accepted.length <= 1 : accepted.length === 1);
    assert.equal(BigInt((await status()).height), BigInt(before.height) + BigInt(accepted.length));
    if (accepted.length) {
      assert.equal(accepted[0].body.accepted, true);
      assert.ok(solutions.some(solution => solution.block_id === accepted[0].body.block_id));
    }
    await stale(jobs);
    if (round % 2) { await control(true); await stale(jobs); }
    await delay(350);
  }
  await control(false);
  console.log('Eight rounds of duplicate submissions, tip invalidation and Stop races passed.');
  await cohort(4);
  await cohort(8);

  await control(true);
  const old = await issue(), solutions = await Promise.all(old.map(job => search(job)));
  const saved = await status();
  await node.stop(); node = await fixture.start();
  assert.equal((await status()).tip, saved.tip);
  assert.equal((await ok('/v1/mining')).external_blocks_accepted, '0');
  await control(true);
  await stale(old);
  for (let i = 0; i < old.length; i++) assert.equal((await submit(old[i], solutions[i])).status, 409);
  const fresh = (await issue(1))[0], solution = await search(fresh);
  assert.equal((await submit(fresh, solution)).status, 200);
  await control(false);
  await cohort(4); // Explicitly relaunched workers use fresh leases after node recovery.
  console.log('WORKER LOAD CHECK PASSED: bounded concurrency, Stop/Start, expiry, duplicate/stale proofs, persisted chain and explicit worker restart.');
} finally { await stopWorkers(); await node.stop(); }
