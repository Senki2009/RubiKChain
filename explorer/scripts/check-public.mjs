// Production HTTP boundary test; synthetic upstream, never a real operator node.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, openSync, closeSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(resolve(app, '../target'), { recursive: true });
const out = mkdtempSync(resolve(app, '../target/public-check-'));
const hash = 'a'.repeat(64), miner = 'b'.repeat(64), token = 'c'.repeat(64);
const calls = [];
let offline = false, child;
const upstream = createServer((req, res) => {
  calls.push({ path: req.url, method: req.method, authorized: req.headers.authorization === `Bearer ${token}` });
  if (offline) { res.writeHead(503); res.end(); return; }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(req.url === '/v1/mining'
    ? { enabled: false, miner, backend: 'cpu', tick_ms: 250, hashes_per_tick: 256 }
    : { chain_id: '42', genesis: hash, height: '1', tip: hash, chainwork: '2', state_root: hash, difficulty_bits: 1, pending: 0, peers: 0, listen_addresses: ['private-listen-canary'], peer_id: 'private-peer-canary' }));
});
await new Promise(ok => upstream.listen(0, '127.0.0.1', ok));
const nodeUrl = `http://127.0.0.1:${upstream.address().port}`;
async function stop() {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise(ok => child.once('exit', ok));
  if (child.connected) child.send({ type: 'stop' }); else child.kill();
  await Promise.race([exited, delay(10000).then(() => { throw Error('Test server did not stop'); })]);
}
const results = [];
try {
  for (const mode of [undefined, 'public', '', 'PUBLIC', 'local', 'launcher']) {
    const reservation = createServer();
    await new Promise(ok => reservation.listen(0, '127.0.0.1', ok));
    const port = reservation.address().port;
    await new Promise(ok => reservation.close(ok));
    const origin = `http://127.0.0.1:${port}`;
    const env = { ...process.env, RUBIK_SITE_MODE: mode, RUBIK_NODE_URL: nodeUrl, RUBIK_MINING_NODE_URL: nodeUrl,
      RUBIK_EXPLORER_MODE: 'live', RUBIK_MINING_MODE: 'live', RUBIK_WALLET_MODE: 'live',
      RUBIK_MINING_CONTROL_TOKEN: token, RUBIK_MINER_ADDRESS: miner, RUBIK_CONTROL_ORIGIN: origin,
      RUBIK_WALLET_ORIGIN: origin, RUBIK_WORKER_STATUS_FILE: resolve(out, 'private-worker.json') };
    if (mode === undefined) delete env.RUBIK_SITE_MODE;
    if (mode === 'launcher') { env.RUBIK_SITE_MODE = 'local'; env.PORT = String(port); }
    writeFileSync(env.RUBIK_WORKER_STATUS_FILE, JSON.stringify({ private: 'private-file-canary' }));
    const fd = openSync(resolve(out, `${mode || 'unset'}.log`), 'a');
    const args = mode === 'launcher' ? [resolve(app, 'scripts/start-public.mjs')]
      : [resolve(app, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)];
    child = spawn(process.execPath, args, { cwd: app, env, windowsHide: true, stdio: mode === 'launcher' ? ['ignore', fd, fd, 'ipc'] : ['ignore', fd, fd] });
    closeSync(fd);
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw Error('Test server exited; see ' + out);
      try { if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; } } catch {}
      await delay(150);
    }
    assert.ok(ready, 'production server ready');
    const before = calls.length;
    const headers = { Host: new URL(origin).host, Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' };
    if (mode !== 'local') {
      for (const [path, method, body] of [
        ['/api/mining/control', 'GET'], ['/api/mining/control', 'POST', { enabled: true }],
        ['/api/mining/worker', 'GET'],
        ...['prepare', 'inspect', 'submit'].map(action => ['/api/wallet/transfer', 'POST', { action }]),
      ]) {
        const response = await fetch(origin + path, { method, headers, body: body && JSON.stringify(body) });
        assert.equal(response.status, 403, `${mode || 'empty'} ${method} ${path}`);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.doesNotMatch(await response.text(), new RegExp(`${token}|private-file-canary`));
      }
      assert.equal(calls.length, before, 'denied requests never reach upstream');
      const mining = await (await fetch(origin + '/mining')).text();
      assert.match(mining, /Read-only website/);
      assert.doesNotMatch(mining, new RegExp(`${miner}|${token}`));
      const wallet = await (await fetch(origin + '/wallet')).text();
      assert.match(wallet, /Your wallet/);
      assert.match(wallet, /transferEnabled\\?":false/);
      assert.doesNotMatch(wallet, new RegExp(token));
      const ru = await (await fetch(origin + '/wallet?lang=ru')).text();
      assert.match(ru, /Ваш кошел/);
    } else {
      const response = await fetch(origin + '/api/mining/control', { headers });
      assert.equal(response.status, 200, 'explicit local mode retains operator reads');
      assert.equal(calls.at(-1).authorized, true);
      const wrongOrigin = await fetch(origin + '/api/mining/control', { method: 'POST', headers: { ...headers, Origin: 'https://untrusted.invalid' }, body: '{"enabled":true}' });
      assert.equal(wrongOrigin.status, 403, 'local origin check retained');
    }
    const read = await fetch(origin + '/api/explorer?resource=status');
    const parsed = await read.json();
    assert.equal(parsed.ok, true); assert.equal(parsed.mode, 'live');
    assert.doesNotMatch(JSON.stringify(parsed), /private-listen-canary|private-peer-canary/);
    assert.equal(read.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(read.headers.get('x-frame-options'), 'DENY');
    assert.equal(read.headers.get('referrer-policy'), 'no-referrer');
    offline = true;
    const unavailable = await (await fetch(origin + '/api/explorer?resource=status')).json();
    assert.equal(unavailable.ok, false); assert.equal(unavailable.mode, 'live');
    offline = false;
    results.push({ mode: mode === undefined ? 'unset/default' : mode || 'empty', passed: true });
    await stop();
  }
  const report = { status: 'passed', upstream: 'synthetic local HTTP fixture', results };
  writeFileSync(resolve(out, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, output: out }));
} finally {
  await stop(); upstream.closeAllConnections(); await new Promise(ok => upstream.close(ok));
}
