import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import assert from 'node:assert/strict';
import { withoutMiningToken } from '../../scripts/lib/worker-env.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '..');
const args = process.argv.slice(2);
if (args.some(arg => !['--check', '--skip-build', '--external', '--gpu'].includes(arg))) throw Error('Unknown argument');
const checking = args.includes('--check');
const gpu = args.includes('--gpu');
if (gpu && args.includes('--external')) throw Error('Choose either --gpu or --external');
if (gpu && process.platform !== 'win32') throw Error('The experimental CUDA worker currently requires Windows x64');
const external = args.includes('--external') || gpu;
mkdirSync(resolve(root, 'target'), { recursive: true });
const data = checking ? mkdtempSync(resolve(root, 'target/rubikcoin-check-')) : resolve(root, 'target/rubikcoin-local');
const origin = 'http://localhost:3000';
const nodeUrl = 'http://127.0.0.1:42021';
const spec = JSON.parse(readFileSync(resolve(root, 'examples/rubikcoin-testnet.json'), 'utf8'));
const env = { ...process.env, RUBIK_EXPLORER_MODE: 'live', RUBIK_MINING_MODE: 'live', RUBIK_WALLET_MODE: 'live',
  RUBIK_NODE_URL: nodeUrl, RUBIK_MINING_NODE_URL: nodeUrl, RUBIK_WORKER_URL: nodeUrl, RUBIK_MINER_ADDRESS: spec.miner,
  RUBIK_CONTROL_ORIGIN: origin, RUBIK_WALLET_ORIGIN: origin, RUBIK_MINING_CONTROL_TOKEN: randomBytes(32).toString('hex') };
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
env[pathKey] = [resolve(process.env.USERPROFILE ?? process.env.HOME ?? root, '.cargo/bin'), resolve(root, 'tools/winlibs/mingw64/bin'), env[pathKey]].join(delimiter);
const binary = resolve(root, `target/debug/rubik-node${process.platform === 'win32' ? '.exe' : ''}`);
const next = resolve(app, 'node_modules/next/dist/bin/next');
const children = new Set();
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}
function launch(command, args, cwd, log, childEnv = env) {
  if (stopping) throw Error('Startup cancelled');
  const fd = log ? openSync(resolve(data, log), 'a') : undefined;
  const child = spawn(command, args, { cwd, env: childEnv, windowsHide: true, stdio: fd === undefined ? 'inherit' : ['ignore', fd, fd] });
  if (fd !== undefined) closeSync(fd);
  children.add(child);
  child.done = new Promise((ok, fail) => {
    child.once('error', error => { children.delete(child); fail(error); });
    child.once('exit', (code, signal) => {
      children.delete(child);
      if (stopping || child.expectedExit || (!log && code === 0)) ok();
      else fail(Error(`${command} exited (${code ?? signal}); see ${log ?? 'console'}`));
    });
  });
  child.done.catch(error => { if (!stopping) { console.error(error.message); stop(1); } });
  return child;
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
    await delay(250);
  }
  throw Error(`Startup failed: ${label}${last ? `: ${last.message}` : ''}`);
}
const control = body => json(`${origin}/api/mining/control`, body ? {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
} : undefined);
try {
  for (const port of [3000, 41021, 42021]) await new Promise((ok, fail) => {
    const server = createServer();
    server.once('error', () => fail(Error(`Port ${port} is occupied. Stop its owner first.`)));
    server.listen(port, '127.0.0.1', () => server.close(ok));
  });
  if (!args.includes('--skip-build')) {
    await launch('cargo', ['build', '--locked', '-p', 'rubik-node', '-p', 'rubik-wallet'], root).done;
    await launch(process.execPath, [next, 'build'], app).done;
  }
  if (gpu) {
    const compiler = resolve(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    const offlineEnv = withoutMiningToken(env);
    await launch(compiler, ['/nologo', '/platform:x64', '/optimize+', `/out:${resolve(root,'target/cuda-hash.exe')}`, resolve(root,'gpu/cuda/Runner.cs')], root, undefined, offlineEnv).done;
    // Verify the actual GPU before advertising the stack as ready.
    await launch(process.execPath, [resolve(root,'scripts/check-cuda-hash.mjs')], root, undefined, offlineEnv).done;
  }
  mkdirSync(data, { recursive: true });
  const nodeDir = resolve(data, 'node');
  const configFile = resolve(nodeDir, 'node.json');
  if (!existsSync(nodeDir)) {
    const specFile = resolve(data, 'spec.json');
    writeFileSync(specFile, JSON.stringify({ ...spec, mining: false }, null, 2), { flag: 'wx' });
    await launch(binary, ['init-node', specFile, nodeDir], root).done;
  }
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  assert.equal(config.genesis.monetary_policy, 'rubik_coin_v1');
  assert.equal(config.api.listen, '127.0.0.1:42021');
  assert.equal(config.network.listen, '/ip4/127.0.0.1/tcp/41021');
  spec.miner = Buffer.from(config.miner).toString('hex');
  assert.match(spec.miner, /^[0-9a-f]{64}$/);
  env.RUBIK_MINER_ADDRESS = spec.miner;
  assert.equal(config.mining, false, 'Keep mining:false in the launcher configuration; use the panel to start mining.');
  const runConfig = external ? resolve(nodeDir, 'worker-node.json') : configFile;
  if (external) writeFileSync(runConfig, JSON.stringify({ ...config, mining_backend: 'external' }, null, 2));
  await launch(binary, ['check-config', runConfig], root).done;
  const node = launch(binary, ['run', runConfig], root, 'node.log');
  const status = await until(() => json(`${nodeUrl}/v1/status`), 'node');
  launch(process.execPath, [next, 'start', '--hostname', '127.0.0.1', '--port', '3000'], app, 'website.log');
  await until(() => control(), 'website');
  const worker = external ? launch(process.execPath, [resolve(root, gpu ? 'scripts/cuda-worker.mjs' : 'scripts/cpu-worker.mjs')], root, 'worker.log') : null;
  assert.equal((await control()).enabled, false);
  for (const scope of ['explorer', 'mining']) {
    const network = await json(`${origin}/api/${scope}?resource=network`);
    assert.equal(network.mode, 'live');
    assert.equal(network.ok, true);
    assert.equal(network.data.status.genesis, status.genesis);
    assert.equal(network.data.monetary.policy, 'rubik_coin_v1');
  }
  const wallet = await json(`${origin}/api/wallet?address=${spec.miner}`);
  assert.equal(wallet.status.genesis, status.genesis);
  for (const page of ['explorer', 'mining', 'wallet']) assert.equal((await fetch(`${origin}/${page}`)).status, 200);
  if (checking && gpu) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    try {
      const page = await browser.newPage();
      // Exercise a delayed control response instead of relying on loopback speed.
      await page.route('**/api/mining/control', async route => {
        if (route.request().method() === 'POST') await delay(300);
        await route.continue();
      });
      await page.goto(`${origin}/mining`);
      const section = page.getByRole('region', {name:'Mining control', exact:true});
      const start = section.getByRole('button', {name:'Start mining', exact:true});
      const halt = section.getByRole('button', {name:'Stop mining', exact:true});
      async function setMining(button, enabled) {
        const [response] = await Promise.all([
          page.waitForResponse(response => response.url() === `${origin}/api/mining/control`
            && response.request().method() === 'POST', {timeout:15000}),
          button.click({timeout:15000}),
        ]);
        assert.equal(response.status(), 200);
        assert.equal((await response.json()).enabled, enabled);
      }
      await setMining(start, true);
      await until(async () => BigInt((await json(`${nodeUrl}/v1/status`)).height) > BigInt(status.height), 'GPU block');
      await setMining(halt, false);
      const paused = await control(), first = await json(`${nodeUrl}/v1/status`);
      assert.equal(paused.enabled, false);
      assert.equal(paused.backend, 'external');
      assert.equal(paused.telemetry.attempts, '0');
      assert.ok(BigInt(paused.external_blocks_accepted) > 0n);
      await delay(1800);
      assert.equal((await json(`${nodeUrl}/v1/status`)).tip, first.tip);
      assert.equal((await control()).external_blocks_accepted, paused.external_blocks_accepted);
      await setMining(start, true);
      await until(async () => BigInt((await json(`${nodeUrl}/v1/status`)).height) > BigInt(first.height), 'GPU resumed');
      await setMining(halt, false);
      assert.equal((await control()).enabled, false);
      const logs = readFileSync(resolve(data,'worker.log'),'utf8').trim().split('\n');
      assert.ok(logs.some(line => { try { const record = JSON.parse(line); return record.accepted === true && record.attempts === 65536; } catch { return false; } }), 'Missing GPU worker receipt');
      console.log('GPU PANEL CHECK PASSED: actual browser Start/Stop/Start, GPU receipts and frozen tip while paused.');
    } finally { await browser.close(); }
    stop();
  } else if (checking) {
    assert.equal((await fetch(`${nodeUrl}/v1/mining`)).status, 401);
    assert.equal((await fetch(`${origin}/api/mining/control`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' }, body: '{"enabled":true}' })).status, 403);
    assert.equal((await control({ enabled: true })).enabled, true);
    await until(async () => BigInt((await json(`${nodeUrl}/v1/status`)).height) > BigInt(status.height), 'mined reward');
    const paused = await control({ enabled: false });
    assert.equal(paused.enabled, false);
    assert.ok(BigInt(paused.telemetry.attempts) >= BigInt(paused.telemetry.blocks_found));
    if (external) {
      assert.equal(paused.backend, 'external');
      assert.ok(BigInt(paused.external_blocks_accepted) > 0n);
      assert.equal(paused.telemetry.attempts, '0');
    } else {
      assert.ok(BigInt(paused.telemetry.blocks_found) > 0n);
      assert.equal(BigInt(paused.telemetry.average_hps), BigInt(paused.telemetry.attempts) * 1000n / BigInt(paused.telemetry.enabled_ms));
    }
    await new Promise(resolve => setTimeout(resolve, 100));
    const frozen = (await control()).telemetry;
    for (const key of ['attempts', 'blocks_found', 'enabled_ms', 'average_hps']) assert.equal(frozen[key], paused.telemetry[key]);
    assert.ok(BigInt(frozen.uptime_ms) > BigInt(paused.telemetry.uptime_ms));
    const rewarded = await json(`${origin}/api/wallet?address=${spec.miner}`);
    assert.ok(BigInt(rewarded.account.locked_rewards) > 0n);
    assert.equal(rewarded.account.balance, '0');
    const transfer = body => json(`${origin}/api/wallet/transfer`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
    });
    const payment = { sender: spec.miner, recipient: 'b'.repeat(64), amount: '125000000', fee: '1' };
    // Locked mining rewards must not be spendable through the wallet API.
    await assert.rejects(() => transfer({ action: 'prepare', transfer: payment }), /HTTP 400/);
    await control({ enabled: true, tick_ms: 10, hashes_per_tick: 4096 });
    await until(async () => BigInt((await json(`${nodeUrl}/v1/status`)).height) >= 101n, 'reward maturity');
    await control({ enabled: false });
    const matured = await json(`${origin}/api/wallet?address=${spec.miner}`);
    const height = BigInt(matured.status.height);
    assert.ok(height >= 101n && height < 2100000n);
    assert.equal(BigInt(matured.account.balance), (height - 100n) * 1000000000n);
    assert.equal(BigInt(matured.account.locked_rewards), 100n * 1000000000n);
    const { request } = await transfer({ action: 'prepare', transfer: payment });
    assert.equal(request.genesis, status.genesis);
    assert.equal(request.chain_id, status.chain_id);
    // Only this isolated --check chain uses the published fixture seed.
    // Never load the user's wallet, password or persistent local network here.
    const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 1)]), format: 'der', type: 'pkcs8' });
    assert.equal(createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'), request.sender);
    const le = value => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return b; };
    const bytes = Buffer.concat([Buffer.from('rubik/tx/v1'), le(request.chain_id), Buffer.from(request.sender, 'hex'), Buffer.from(request.recipient, 'hex'), le(request.amount), le(request.fee), le(request.nonce)]);
    const signed = { ...payment, chain_id: request.chain_id, nonce: request.nonce, signature: sign(null, bytes, key).toString('hex') };
    const inspected = await transfer({ action: 'inspect', request, signed });
    const submitted = await transfer({ action: 'submit', request, signed });
    assert.equal(submitted.id, inspected.id);
    assert.equal(submitted.status, 'pending');
    assert.equal((await transfer({ action: 'submit', request, signed })).id, submitted.id);
    const pending = await json(`${origin}/api/wallet?address=${spec.miner}`);
    assert.equal(pending.account.balance, matured.account.balance);
    assert.equal(pending.pool.items.filter(tx => tx.id === submitted.id).length, 1);
    await control({ enabled: true });
    await until(async () => (await json(`${nodeUrl}/v1/transactions/${submitted.id}`)).status === 'confirmed', 'reward transfer confirmation');
    await control({ enabled: false });
    const settled = await json(`${origin}/api/wallet?address=${spec.miner}`);
    const receiver = await json(`${origin}/api/wallet?address=${payment.recipient}`);
    assert.equal(receiver.account.balance, payment.amount);
    assert.equal(settled.account.nonce, '1');
    assert.equal(BigInt(settled.account.balance), (BigInt(settled.status.height) - 100n) * 1000000000n - BigInt(payment.amount) - BigInt(payment.fee));
    assert.equal(BigInt(settled.account.locked_rewards), 100n * 1000000000n + BigInt(payment.fee));
    assert.ok(settled.history.items.some(item => item.transaction.id === submitted.id));
    assert.equal(settled.pool.items.some(tx => tx.id === submitted.id), false);
    if (worker) { worker.expectedExit = true; worker.kill('SIGTERM'); await worker.done; }
    node.expectedExit = true;
    node.kill('SIGTERM');
    await node.done;
    launch(binary, ['run', runConfig], root, 'node.log');
    const restarted = await until(() => json(`${nodeUrl}/v1/status`), 'node restart');
    assert.equal(restarted.tip, settled.status.tip);
    const reset = await control();
    assert.equal(reset.enabled, false);
    assert.equal(reset.telemetry.attempts, '0');
    assert.equal(reset.telemetry.blocks_found, '0');
    assert.equal(reset.telemetry.enabled_ms, '0');
    assert.equal(reset.telemetry.average_hps, null);
    const restored = await json(`${origin}/api/wallet?address=${spec.miner}`);
    assert.deepEqual(restored.account, settled.account);
    assert.equal((await json(`${origin}/api/wallet?address=${payment.recipient}`)).account.balance, payment.amount);
    assert.equal((await json(`${nodeUrl}/v1/transactions/${submitted.id}`)).status, 'confirmed');
    console.log(`COIN CHECK PASSED (${external ? 'external worker' : 'built-in CPU'}): measurements, pause/restart counters, locked rewards, maturity, exact balances/fees, signed transfer, duplicate submission, history and database restart.`);
    stop();
  } else console.log(`RubikCoin local test network is ready. Mining is paused.\nWorker: ${gpu ? 'experimental CUDA GPU' : external ? 'external CPU' : 'built-in CPU'}\nExplorer: ${origin}/explorer\nMining: ${origin}/mining\nWallet: ${origin}/wallet\nWatch address: ${spec.miner}\nThe default address is a PUBLIC FIXTURE; use setup-local-wallet.ps1 for your own test wallet. Rewards mature after 100 blocks.\nData and logs: ${data}\nCtrl+C stops this stack; the database is preserved.`);
} catch (error) { console.error(error); stop(1); }
