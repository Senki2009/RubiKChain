// Bounded real-clock, multi-process check. Test coins and loopback endpoints only.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { root, trackedProcess, request } from './lib/worker-fixture.mjs';
import { withoutMiningToken } from './lib/worker-env.mjs';
import { auditChain } from './lib/timed-audit.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--epochs' || !/^[2-6]$/.test(args[1]))) {
  throw Error('Usage: node scripts/check-network-soak.mjs [--epochs 2..6] (default: 3)');
}
const epochs = args.length ? Number(args[1]) : 3;
const binary = resolve(root, `target/debug/rubik-node${process.platform === 'win32' ? '.exe' : ''}`);
const offlineEnv = withoutMiningToken();
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const binaryHash = sha(binary); // Fail before creating processes if not built.
mkdirSync(resolve(root, 'target'), {recursive:true});
const directory = mkdtempSync(resolve(root, 'target/network-soak-'));
const reportFile = resolve(directory, 'report.json');
const spec = {chain_id:'96', difficulty_bits:4, monetary_policy:'rubik_coin_v1', allocations:[],
  miner:'04'.repeat(32), mining:false, mining_backend:'cpu', listen:'/ip4/127.0.0.1/tcp/0',
  bootstrap:[], api_listen:'127.0.0.1:0', timing:{genesis_time:Math.floor(Date.now()/1000)-1}};
const report = {version:1, status:'running', started_at:new Date().toISOString(),
  epochs, spec, platform:process.platform, arch:process.arch, node_version:process.version,
  binary_sha256:binaryHash, harness_sha256:sha(resolve(root,'scripts/check-network-soak.mjs')),
  audit_sha256:sha(resolve(root,'scripts/lib/timed-audit.mjs')),
  git_revision:execFileSync('git',['rev-parse','HEAD'], {cwd:root,env:offlineEnv,encoding:'utf8',windowsHide:true}).trim(),
  tracked_changes:execFileSync('git',['status','--porcelain','--untracked-files=no'], {cwd:root,env:offlineEnv,encoding:'utf8',windowsHide:true}).trim() !== '',
  checkpoints:[], recovery:[], resources:[], warnings:[]};
const save = () => writeFileSync(reportFile, JSON.stringify(report, null, 2));
save();
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => {
  report.status = 'interrupted'; report.finished_at = new Date().toISOString(); save();
});
const records = [];
const fields = ['genesis','height','tip','chainwork','state_root','next_target','next_work','last_timestamp'];
const head = status => Object.fromEntries(fields.map(field => [field,status[field]]));
let lastSample = -Infinity;

function fixture(name, bootstrap = []) {
  const specFile = resolve(directory, `${name}-spec.json`), data = resolve(directory,name);
  writeFileSync(specFile, JSON.stringify({...spec, bootstrap}));
  execFileSync(binary, ['init-node',specFile,data], {cwd:root,env:offlineEnv,windowsHide:true,stdio:'pipe',timeout:10000});
  const configFile = resolve(data,'node.json');
  const config = JSON.parse(readFileSync(configFile));
  config.tick_ms = 20; config.hashes_per_tick = 4096; config.network.sync_ms = 100;
  writeFileSync(configFile, JSON.stringify(config));
  const record = {name, data, configFile, config, token:randomBytes(32).toString('hex'), active:false};
  records.push(record); return record;
}
async function start(record) {
  let ready;
  const address = new Promise(resolve => { ready = resolve; });
  record.process = trackedProcess(binary, ['run',record.configFile],
    {...offlineEnv,RUBIK_MINING_CONTROL_TOKEN:record.token}, line => {
      try { const log = JSON.parse(line); if (log.fields?.event === 'api_started') ready(log.fields.address); } catch {}
    });
  record.active = true;
  let timer;
  try {
    const listening = await Promise.race([address,
      record.process.done.then(() => { throw Error(`${record.name} exited during startup: ${record.process.tail.join('\n')}`); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${record.name} startup timeout`)),15000); }),
    ]);
    record.origin = `http://${listening}`;
  } finally { clearTimeout(timer); }
}
async function stop(record) {
  record.active = false;
  if (record.process) await record.process.stop();
}
function alive() {
  for (const record of records.filter(r => r.active)) {
    assert.ok(!record.process.ended, `${record.name} exited: ${record.process.tail.join('\n')}`);
  }
}
async function ok(record, path, method, body) {
  for (let retry = 0; retry < 10; retry++) {
    const response = await request(record.origin, record.token, path, method, body);
    if (response.status === 429) { await delay(200); continue; }
    assert.equal(response.status, 200, `${record.name} ${path}: ${JSON.stringify(response.body)}`);
    return response.body;
  }
  throw Error(`${record.name}: HTTP rate limit did not recover`);
}
const status = record => ok(record,'/v1/status');
const control = (record, enabled) => ok(record,'/v1/mining','POST',{enabled});

async function sample(force = false) {
  if (!force && performance.now() - lastSample < 15000) return;
  lastSample = performance.now();
  const current = records.filter(r => r.active);
  const entry = {at:new Date().toISOString(), nodes:[]};
  try {
    let memory;
    if (process.platform === 'win32') {
      const ids = current.map(r => r.process.child.pid);
      assert.ok(ids.every(Number.isSafeInteger));
      const {stdout} = await promisify(execFile)('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
        `Get-Process -Id ${ids.join(',')} -ErrorAction Stop | Select-Object Id,WorkingSet64 | ConvertTo-Json -Compress`],
      {env:offlineEnv,windowsHide:true,timeout:10000});
      memory = new Map([JSON.parse(stdout)].flat().map(row => [row.Id,row.WorkingSet64]));
      entry.source = 'Windows WorkingSet64';
    } else if (process.platform === 'linux') {
      memory = new Map(await Promise.all(current.map(async record => {
        const pid = record.process.child.pid;
        const data = await readFile(`/proc/${pid}/status`, 'utf8');
        const value = /^VmRSS:\s+(\d+) kB$/m.exec(data);
        assert.ok(value, 'VmRSS missing'); return [pid,Number(value[1]) * 1024];
      })));
      entry.source = 'Linux VmRSS';
    } else { throw Error(`RSS collection unsupported on ${process.platform}`); }
    entry.nodes = current.map(record => ({name:record.name,pid:record.process.child.pid,
      rss_bytes:memory.get(record.process.child.pid),database_bytes:statSync(resolve(record.data,'chain.redb')).size}));
    assert.ok(entry.nodes.every(row => Number.isSafeInteger(row.rss_bytes) && row.rss_bytes > 0));
  } catch (error) { entry.error = error.message; }
  report.resources.push(entry); save();
}
async function waitFor(label, ready, timeoutMs = 45000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    alive();
    const result = await ready();
    if (result) return result;
    await delay(250);
  }
  throw Error(`Timeout: ${label}`);
}
async function synchronized(source, expected) {
  const started = performance.now();
  const snapshots = await waitFor('peer convergence', async () => {
    const snapshots = await Promise.all(records.filter(r => r.active).map(async record =>
      ({name:record.name, status:await status(record)})));
    return snapshots.every(item => JSON.stringify(head(item.status)) === JSON.stringify(head(expected))) && snapshots;
  });
  assert.deepEqual(head(await status(source)), head(expected));
  return {elapsed_ms:Math.round(performance.now()-started), nodes:snapshots};
}
async function checkRewards(expected) {
  for (const record of records.filter(r => r.active)) {
    const monetary = await ok(record,'/v1/monetary');
    const account = await ok(record,`/v1/accounts/${spec.miner}`);
    assert.equal(monetary.minted, expected.minted);
    assert.equal(monetary.locked, expected.locked);
    assert.equal(account.balance, expected.balance);
    assert.equal(account.locked_rewards, expected.locked);
    assert.equal(account.nonce,'0');
  }
}

console.log(`Report: ${reportFile}`);
const started = performance.now();
try {
  const source = fixture('source'); await start(source);
  const initial = await waitFor('P2P listener', async () => {
    const state = await status(source); return state.listen_addresses.length > 0 && state;
  });
  assert.equal(initial.height,'0');
  const seed = initial.listen_addresses[0];
  // Preserve the bound port and persisted peer identity across the source restart.
  source.config.network.listen = seed;
  writeFileSync(source.configFile, JSON.stringify(source.config));
  const observer = fixture('observer',[seed]); await start(observer);
  await synchronized(source,initial);
  let late;
  for (let epoch = 1; epoch <= epochs; epoch++) {
    const desired = BigInt(epoch * 60 + 2);
    await control(source,true);
    let milestone = 0n;
    await waitFor(`epoch ${epoch}`, async () => {
      const current = await status(source);
      await sample();
      if (BigInt(current.height) >= milestone + 15n) {
        milestone = BigInt(current.height);
        console.log(`Epoch ${epoch}/${epochs}: height ${current.height}, next work ${current.next_work}`);
      }
      return BigInt(current.height) >= desired;
    }, 180000);
    await control(source,false);
    const frozen = await status(source);
    await delay(1100);
    assert.deepEqual(head(await status(source)),head(frozen), 'Mining changed after Stop');
    const sync = await synchronized(source,frozen);
    const audit = await auditChain(height => ok(source,`/v1/blocks/${height}`), frozen, spec, initial.genesis);
    assert.ok(audit.boundaries.length >= epoch);
    await checkRewards(audit.rewards);
    report.checkpoints.push({epoch, ...sync, audit});
    await sample(true); save();
    if (epoch === 1) {
      await stop(observer); // It misses the next entire epoch while the late node follows.
      late = fixture('late',[seed]); await start(late);
      report.recovery.push({kind:'late_join', ...(await synchronized(source,frozen))});
    }
    if (epoch === 2) {
      const restartStarted = performance.now();
      await stop(source); await start(source);
      const restored = await status(source);
      assert.deepEqual(head(restored),head(frozen));
      assert.equal(restored.peer_id,initial.peer_id);
      assert.equal((await ok(source,'/v1/mining')).enabled,false);
      await start(observer);
      const recovery = await synchronized(source,frozen);
      await checkRewards(audit.rewards);
      report.recovery.push({kind:'source_restart_and_observer_catchup',
        total_ms:Math.round(performance.now()-restartStarted), ...recovery});
    }
    save();
  }
  // Reopen every persisted database, including the late joiner, at the final tip.
  const final = await status(source);
  for (const record of records) await stop(record);
  for (const record of records) {
    await start(record);
    assert.deepEqual(head(await status(record)),head(final));
    assert.equal((await ok(record,'/v1/mining')).enabled,false);
  }
  await checkRewards(report.checkpoints.at(-1).audit.rewards);
  report.recovery.push({kind:'all_databases_reopened', ...(await synchronized(source,final))});
  await sample(true);
  const missing = report.resources.filter(entry => entry.error).length;
  if (missing) report.warnings.push(`${missing} resource samples unavailable; see resources[].error`);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error.message; process.exitCode = 1;
} finally {
  await Promise.all(records.map(stop));
  report.finished_at = new Date().toISOString();
  report.elapsed_ms = Math.round(performance.now()-started);
  save();
  console.log(`${report.status.toUpperCase()}: ${reportFile}`);
  if (report.error) console.error(report.error);
}
