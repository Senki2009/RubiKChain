import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '..');
const checking = process.argv.includes('--check');
const skipBuild = process.argv.includes('--skip-build');
if (process.argv.slice(2).some(arg => !['--check', '--skip-build'].includes(arg))) throw Error('Unknown argument');
mkdirSync(resolve(root, 'target'), { recursive: true });
// A CI check must initialize its own chain, even when a cache leaves an empty
// persistent directory behind. init-testnet requires a nonexistent destination.
const data = checking
  ? resolve(mkdtempSync(resolve(root, 'target/rubikscan-check-')), 'network')
  : resolve(root, 'target/rubikscan-local');
const env = { ...process.env, RUBIK_SITE_MODE: 'local', RUBIK_EXPLORER_MODE: 'live', RUBIK_MINING_MODE: 'live', RUBIK_NODE_URL: 'http://127.0.0.1:42001' };
env.RUBIK_MINING_CONTROL_TOKEN = randomBytes(32).toString('hex');
env.RUBIK_MINING_NODE_URL = 'http://127.0.0.1:42002';
env.RUBIK_CONTROL_ORIGIN = 'http://localhost:3000';
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
env[pathKey] = [resolve(process.env.USERPROFILE ?? process.env.HOME ?? root, '.cargo/bin'), resolve(root, 'tools/winlibs/mingw64/bin'), env[pathKey]].join(delimiter);
const binary = resolve(root, `target/debug/rubik-node${process.platform === 'win32' ? '.exe' : ''}`);
const next = resolve(app, 'node_modules/next/dist/bin/next');
const children = new Set();
let stopping = false;
function launch(command, args, cwd, log) {
  if (stopping) throw Error('Startup cancelled');
  const fd = log ? openSync(resolve(data, log), 'a') : undefined;
  const child = spawn(command, args, { cwd, env, stdio: fd === undefined ? 'inherit' : ['ignore', fd, fd], windowsHide: true });
  if (fd !== undefined) closeSync(fd);
  children.add(child);
  child.done = new Promise((ok, fail) => {
    child.once('error', fail);
    child.once('exit', (code, signal) => {
      children.delete(child);
      code === 0 || stopping ? ok() : fail(Error(`${command} exited (${code ?? signal}); see ${log ?? 'console'}`));
    });
  });
  // Attach immediately so a background failure cannot become unhandled.
  child.done.catch(error => { if (!stopping) { console.error(error.message); stop(1); } });
  return child;
}
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
async function json(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Error(`${url}: HTTP ${response.status}`);
  return response.json();
}
async function until(fn, label) {
  const deadline = Date.now() + 90000;
  let last;
  while (!stopping && Date.now() < deadline) {
    try { const result = await fn(); if (result) return result; } catch (error) { last = error; }
    await delay(500);
  }
  throw Error(`Timed out: ${label}${last ? `: ${last.message}` : ''}`);
}
async function read(resource, id) {
  const result = await json(`http://127.0.0.1:3000/api/explorer?${new URLSearchParams({ resource, ...(id ? { id } : {}) })}`);
  assert.equal(result.mode, 'live');
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.data;
}
async function nodeMining(index, enabled) {
  const state = await json(`http://127.0.0.1:${42000 + index}/v1/mining`, {
    headers: { Authorization: `Bearer ${env.RUBIK_MINING_CONTROL_TOKEN}`, 'Content-Type': 'application/json' },
    ...(enabled === undefined ? {} : { method: 'POST', body: JSON.stringify({ enabled }) }),
  });
  if (enabled !== undefined) assert.equal(state.enabled, enabled);
  return state;
}
async function settledNetwork() {
  return until(async () => {
    const states = await Promise.all([1, 2, 3].map(index => json(`http://127.0.0.1:${42000 + index}/v1/status`)));
    for (const state of states) {
      assert.equal(state.tip, states[0].tip, 'Paused nodes must agree on the tip');
      assert.equal(state.state_root, states[0].state_root, 'Paused nodes must agree on state');
      assert.equal(state.chainwork, states[0].chainwork, 'Paused nodes must agree on work');
    }
    return states[0];
  }, 'paused network convergence');
}
try {
  for (const port of [3000, 41001, 41002, 41003, 42001, 42002, 42003]) {
    await new Promise((ok, fail) => {
      const server = createServer();
      server.once('error', () => fail(Error(`Port ${port} is occupied. Stop its owner before starting the local stack.`)));
      server.listen(port, '127.0.0.1', () => server.close(ok));
    });
  }
  if (!skipBuild) {
    await launch('cargo', ['build', '--locked', '-p', 'rubik-node'], root).done;
    await launch(process.execPath, [next, 'build'], app).done;
  }
  if (!existsSync(data)) await launch(binary, ['init-testnet', data], root).done;
  for (const name of ['transfer-http.json', 'node1.json', 'node2.json', 'node3.json']) {
    if (!existsSync(resolve(data, name))) {
      throw Error(`Incomplete local testnet: ${data} is missing ${name}. Preserve existing data and inspect it; use npm run test:live for a fresh isolated check.`);
    }
  }
  const fixture = JSON.parse(readFileSync(resolve(data, 'transfer-http.json'), 'utf8'));
  const minerConfig = JSON.parse(readFileSync(resolve(data, 'node2.json'), 'utf8'));
  env.RUBIK_MINER_ADDRESS ||= Buffer.from(minerConfig.miner).toString('hex');
  console.log(`Public local testnet keys and test coins only. Persistent data: ${data}`);
  for (let i = 1; i <= 3; i++) launch(binary, ['run', resolve(data, `node${i}.json`)], root, `node${i}.log`);
  const statuses = [];
  for (let i = 1; i <= 3; i++) statuses.push(await until(() => json(`http://127.0.0.1:${42000 + i}/v1/status`), `node ${i}`));
  for (const status of statuses) { assert.equal(status.chain_id, fixture.chain_id); assert.equal(status.genesis, statuses[0].genesis); }
  const account = await json(`${env.RUBIK_NODE_URL}/v1/accounts/${fixture.sender}`);
  // A single public fixture transfer, idempotent across restarts. Never uses wallet keys.
  if (account.nonce === '0') await json(`${env.RUBIK_NODE_URL}/v1/transactions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fixture) });
  await until(async () => (await json(`${env.RUBIK_NODE_URL}/v1/accounts/${fixture.recipient}`)).balance === '100', 'fixture confirmation');
  launch(process.execPath, [next, 'start', '--hostname', '127.0.0.1', '--port', '3000'], app, 'explorer.log');
  await until(() => read('status'), 'live explorer');
  const status = await read('status');
  assert.equal(status.genesis, statuses[0].genesis);
  const miningStatus = await json('http://127.0.0.1:3000/api/mining?resource=status');
  assert.equal(miningStatus.mode, 'live');
  assert.equal(miningStatus.data.genesis, status.genesis);
  assert.equal(miningStatus.data.chain_id, status.chain_id);
  const miningPage = await json('http://127.0.0.1:3000/api/mining?resource=blocks');
  assert.equal(miningPage.mode, 'live');
  assert.ok(miningPage.data.items.length > 0);
  const observed = await read('block', miningPage.data.items[0].id);
  assert.equal(observed.miner, miningPage.data.items[0].miner);
  assert.equal(observed.height, miningPage.data.items[0].height);
  if (miningPage.data.next_before) {
    const older = await json(`http://127.0.0.1:3000/api/mining?resource=blocks&before=${miningPage.data.next_before}`);
    assert.equal(older.mode, 'live');
    assert.ok(older.data.items.every(item => BigInt(item.height) < BigInt(miningPage.data.next_before)));
  }
  assert.equal((await fetch('http://127.0.0.1:3000/api/mining?resource=blocks&before=invalid')).status, 400);
  assert.equal((await fetch('http://127.0.0.1:3000/api/mining?resource=status', { method: 'POST' })).status, 405);
  assert.equal((await fetch('http://127.0.0.1:3000/mining')).status, 200);
  const controlUrl = 'http://localhost:3000/api/mining/control';
  const control = await json(controlUrl);
  assert.equal(control.miner, Buffer.from(minerConfig.miner).toString('hex'));
  assert.equal((await fetch('http://127.0.0.1:42002/v1/mining')).status, 401);
  assert.equal((await fetch(controlUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' }, body: '{"enabled":false}' })).status, 403);
  for (const enabled of [false, false, true]) {
    const response = await json(controlUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' }, body: JSON.stringify({ enabled }) });
    assert.equal(response.enabled, enabled);
    assert.equal((await json(controlUrl)).enabled, enabled);
  }
  const controlHeaders = { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' };
  assert.equal((await fetch(controlUrl, { method: 'POST', headers: controlHeaders, body: '{"enabled":false,"tick_ms":0}' })).status, 400);
  assert.equal((await json(controlUrl)).enabled, true);
  const configured = await json(controlUrl, { method: 'POST', headers: controlHeaders, body: '{"tick_ms":250,"hashes_per_tick":512}' });
  assert.equal(configured.tick_ms, 250);
  assert.equal(configured.hashes_per_tick, 512);
  await json(controlUrl, { method: 'POST', headers: controlHeaders, body: JSON.stringify({ tick_ms: control.tick_ms, hashes_per_tick: control.hashes_per_tick, enabled: control.enabled }) });

  // Start/Stop above runs with live competing miners. Cross-resource assertions
  // below need a settled chain: a previously observed inclusion can be orphaned
  // during those controls. Pause every owned node and let one miner confirm the
  // fixture (including automatic orphan requeue) before taking the final snapshot.
  const miningBeforeSnapshot = await Promise.all([1, 2, 3].map(index => nodeMining(index)));
  for (const index of [1, 2, 3]) await nodeMining(index, false);
  await settledNetwork();
  await nodeMining(2, true);
  await until(async () => {
    const accounts = await Promise.all([1, 2, 3].map(index => json(`http://127.0.0.1:${42000 + index}/v1/accounts/${fixture.recipient}`)));
    return accounts.every(value => value.balance === '100');
  }, 'fixture confirmation on every node');
  await nodeMining(2, false);
  const settled = await settledNetwork();
  assert.equal((await read('address', fixture.recipient)).balance, '100');
  const page = await read('blocks');
  assert.ok(page.items.length > 0);
  const block = await read('block', page.items[0].id);
  assert.equal(block.id, page.items[0].id);
  assert.equal(block.canonical, true);
  if (page.next_before) {
    const older = await json(`http://127.0.0.1:3000/api/explorer?resource=blocks&before=${page.next_before}`);
    assert.equal(older.mode, 'live');
    assert.equal(older.ok, true);
    assert.ok(older.data.items.every(item => BigInt(item.height) < BigInt(page.next_before)));
    assert.ok(older.data.items.every(item => !page.items.some(current => current.id === item.id)));
  }
  const invalid = await fetch('http://127.0.0.1:3000/api/explorer?resource=block&id=invalid');
  assert.equal(invalid.status, 400);
  const missing = await json(`http://127.0.0.1:3000/api/explorer?resource=tx&id=${'0'.repeat(64)}`);
  assert.equal(missing.mode, 'live');
  assert.equal(missing.kind, 'missing');
  // Hash the public signed fixture using the core's documented transaction encoding.
  const { createHash } = await import('node:crypto');
  const u64 = value => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return b; };
  const id = createHash('sha256').update(Buffer.concat([
    Buffer.from('rubik/txid/v1'), Buffer.from('rubik/tx/v1'), u64(fixture.chain_id),
    Buffer.from(fixture.sender, 'hex'), Buffer.from(fixture.recipient, 'hex'),
    u64(fixture.amount), u64(fixture.fee), u64(fixture.nonce), Buffer.from(fixture.signature, 'hex'),
  ])).digest('hex');
  const tx = await until(async () => { const value = await read('tx', id); return value.status === 'confirmed' && value; }, 'explorer transaction');
  assert.equal(tx.transaction.amount, '100');
  const history = await read('history', fixture.recipient);
  assert.equal(history.address, fixture.recipient);
  assert.ok(history.items.some(item => item.transaction.id === id));
  assert.equal(history.next_cursor, null);
  const feed = await read('transactions');
  assert.equal(feed.address, null);
  assert.ok(feed.items.some(item => item.transaction.id === id));
  const pool = await read('mempool');
  assert.equal(pool.items.some(item => item.id === id), false);
  assert.ok(pool.total >= pool.items.length);
  assert.ok((await read('block', tx.block)).transactions.some(item => item.id === id));
  assert.equal((await read('status')).tip, settled.tip, 'Read checks must keep the paused tip');
  // Exercise restoration in --check too, so the persistent launcher's behavior
  // is covered before the isolated processes are stopped.
  for (const index of [1, 2, 3]) await nodeMining(index, miningBeforeSnapshot[index - 1].enabled);
  const restoredMining = await Promise.all([1, 2, 3].map(index => nodeMining(index)));
  assert.deepEqual(restoredMining.map(state => state.enabled), miningBeforeSnapshot.map(state => state.enabled));
  console.log(`LIVE CHECK PASSED: node, blocks, transaction ${id}, address, mining panel.\nRubikScan: http://localhost:3000/explorer\nMining: http://localhost:3000/mining\nCtrl+C stops this stack; databases are preserved.`);
  if (checking) stop();
} catch (error) { console.error(error); stop(1); }
