import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '..');
const args = process.argv.slice(2);
if (args.some(arg => !['--check', '--skip-build'].includes(arg))) throw Error('Unknown argument');
const checking = args.includes('--check');
mkdirSync(resolve(root, 'target'), { recursive: true });
const data = checking ? mkdtempSync(resolve(root, 'target/rubikcoin-check-')) : resolve(root, 'target/rubikcoin-local');
const origin = 'http://localhost:3000';
const nodeUrl = 'http://127.0.0.1:42021';
const spec = JSON.parse(readFileSync(resolve(root, 'examples/rubikcoin-testnet.json'), 'utf8'));
const env = { ...process.env, RUBIK_EXPLORER_MODE: 'live', RUBIK_MINING_MODE: 'live', RUBIK_WALLET_MODE: 'live',
  RUBIK_NODE_URL: nodeUrl, RUBIK_MINING_NODE_URL: nodeUrl, RUBIK_MINER_ADDRESS: spec.miner,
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
function launch(command, args, cwd, log) {
  if (stopping) throw Error('Startup cancelled');
  const fd = log ? openSync(resolve(data, log), 'a') : undefined;
  const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: fd === undefined ? 'inherit' : ['ignore', fd, fd] });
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
  await launch(binary, ['check-config', configFile], root).done;
  const node = launch(binary, ['run', configFile], root, 'node.log');
  const status = await until(() => json(`${nodeUrl}/v1/status`), 'node');
  launch(process.execPath, [next, 'start', '--hostname', '127.0.0.1', '--port', '3000'], app, 'website.log');
  await until(() => control(), 'website');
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
  if (checking) {
    assert.equal((await fetch(`${nodeUrl}/v1/mining`)).status, 401);
    assert.equal((await fetch(`${origin}/api/mining/control`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' }, body: '{"enabled":true}' })).status, 403);
    assert.equal((await control({ enabled: true })).enabled, true);
    await until(async () => BigInt((await json(`${nodeUrl}/v1/status`)).height) > BigInt(status.height), 'mined reward');
    assert.equal((await control({ enabled: false })).enabled, false);
    const rewarded = await json(`${origin}/api/wallet?address=${spec.miner}`);
    assert.ok(BigInt(rewarded.account.locked_rewards) > 0n);
    node.expectedExit = true;
    node.kill('SIGTERM');
    await node.done;
    launch(binary, ['run', configFile], root, 'node.log');
    const restarted = await until(() => json(`${nodeUrl}/v1/status`), 'node restart');
    assert.equal(restarted.tip, rewarded.status.tip);
    assert.equal((await control()).enabled, false);
    assert.equal((await json(`${origin}/api/wallet?address=${spec.miner}`)).account.locked_rewards, rewarded.account.locked_rewards);
    console.log('COIN CHECK PASSED: shared genesis, live pages, wallet, protected start/stop, locked reward and database restart.');
    stop();
  } else console.log(`RubikCoin local test network is ready. Mining is paused.\nExplorer: ${origin}/explorer\nMining: ${origin}/mining\nWallet: ${origin}/wallet\nWatch address: ${spec.miner}\nThe default address is a PUBLIC FIXTURE; use setup-local-wallet.ps1 for your own test wallet. Rewards mature after 100 blocks.\nData and logs: ${data}\nCtrl+C stops this stack; the database is preserved.`);
} catch (error) { console.error(error); stop(1); }
