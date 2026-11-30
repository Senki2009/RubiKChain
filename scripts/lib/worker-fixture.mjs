// Disposable loopback fixtures shared by worker integration checks.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const binary = resolve(root, `target/debug/rubik-node${process.platform === 'win32' ? '.exe' : ''}`);
const children = new Set();
let stopping = false;
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, async () => {
    stopping = true;
    await Promise.allSettled([...children].map(child => child.stop()));
    process.exit(code);
  });
}

export function trackedProcess(command, args, env, onLine = () => {}) {
  if (stopping) throw Error('Worker check interrupted');
  const child = spawn(command, args, {cwd:root, windowsHide:true, env, stdio:['ignore','pipe','pipe']});
  const state = { child, ended:false, error:null, code:null, tail:[] };
  const done = new Promise(resolve => {
    child.once('error', error => { state.error = error; });
    child.once('close', code => { state.ended = true; state.code = code; resolve(); });
  });
  for (const stream of [child.stdout, child.stderr]) {
    let pending = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      pending += chunk;
      const lines = pending.split('\n'); pending = lines.pop();
      for (const line of lines) {
        state.tail.push(line); if (state.tail.length > 8) state.tail.shift();
        onLine(line);
      }
    });
  }
  const tracked = Object.assign(state, { done, async stop() {
    if (state.ended) return;
    child.kill('SIGTERM');
    const kill = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await done; } finally { clearTimeout(kill); }
  }});
  children.add(tracked);
  done.then(() => children.delete(tracked));
  return tracked;
}

export function workerFixture({timed = false, mining = true} = {}) {
  mkdirSync(resolve(root, 'target'), {recursive:true});
  const path = mkdtempSync(resolve(root, 'target/worker-check-'));
  const spec = { chain_id:'91', difficulty_bits:4, monetary_policy:'rubik_coin_v1', allocations:[], miner:'03'.repeat(32),
    mining, mining_backend:'external', listen:'/ip4/127.0.0.1/tcp/0', bootstrap:[], api_listen:'127.0.0.1:0',
    ...(timed ? {timing:{genesis_time:Math.floor(Date.now()/1000)-1}} : {}) };
  writeFileSync(resolve(path, 'spec.json'), JSON.stringify(spec));
  const data = resolve(path, 'node');
  execFileSync(binary, ['init-node', resolve(path,'spec.json'), data], {windowsHide:true, stdio:'pipe'});
  const configFile = resolve(data, 'node.json');
  const config = JSON.parse(readFileSync(configFile)); config.network = null;
  writeFileSync(configFile, JSON.stringify(config));
  const token = randomBytes(32).toString('hex');
  return { path, spec, token, async start() {
    let ready;
    const address = new Promise(resolve => { ready = resolve; });
    const node = trackedProcess(binary, ['run', configFile], {...process.env, RUBIK_MINING_CONTROL_TOKEN:token}, line => {
      try { const log = JSON.parse(line); if (log.fields?.event === 'api_started') ready(log.fields.address); } catch {}
    });
    let timer;
    try {
      const listening = await Promise.race([
        address,
        node.done.then(() => { throw node.error ?? Error(`Node exited before startup (${node.code}): ${node.tail.join('\n')}`); }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Node startup timeout')), 10000); }),
      ]);
      return Object.assign(node, {origin:`http://${listening}`});
    } catch (error) { await node.stop(); throw error; }
    finally { clearTimeout(timer); }
  }};
}

export async function request(origin, token, path, method = 'GET', body) {
  const response = await fetch(`${origin}${path}`, {method,
    headers:{Authorization:`Bearer ${token}`, 'Content-Type':'application/json'},
    body:body === undefined ? undefined : JSON.stringify(body), signal:AbortSignal.timeout(5000)});
  return {status:response.status, body:await response.json()};
}
