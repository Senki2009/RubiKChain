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
import { testKey, signTransfer, transactionId, TransferAudit } from './lib/transfer-audit.mjs';
import { parseSoakOptions, summarizeResources } from './lib/soak-report.mjs';

const {transfers, epochs, minutes, drainSeconds} = parseSoakOptions(process.argv.slice(2));
const senderKey = testKey(81), peerKey = testKey(82), recipientKey = testKey(83);
const binary = resolve(root, `target/debug/rubik-node${process.platform === 'win32' ? '.exe' : ''}`);
const offlineEnv = withoutMiningToken();
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const binaryHash = sha(binary); // Fail before creating processes if not built.
mkdirSync(resolve(root, 'target'), {recursive:true});
const directory = mkdtempSync(resolve(root, 'target/network-soak-'));
const reportFile = resolve(directory, 'report.json');
const spec = {chain_id:'96', difficulty_bits:4, monetary_policy:'rubik_coin_v1', allocations:[],
  miner:transfers ? senderKey.address : '04'.repeat(32), mining:false, mining_backend:'cpu', listen:'/ip4/127.0.0.1/tcp/0',
  bootstrap:[], api_listen:'127.0.0.1:0', timing:{genesis_time:Math.floor(Date.now()/1000)-1}};
const report = {version:2, status:'running', started_at:new Date().toISOString(),
  epochs, minutes, drain_seconds:minutes ? drainSeconds : null,
  mode:minutes ? 'duration' : transfers ? 'transfers' : 'empty', spec, platform:process.platform, arch:process.arch, node_version:process.version,
  binary_sha256:binaryHash, harness_sha256:sha(resolve(root,'scripts/check-network-soak.mjs')),
  audit_sha256:sha(resolve(root,'scripts/lib/timed-audit.mjs')),
  transfer_audit_sha256:sha(resolve(root,'scripts/lib/transfer-audit.mjs')),
  report_code_sha256:sha(resolve(root,'scripts/lib/soak-report.mjs')),
  git_revision:execFileSync('git',['rev-parse','HEAD'], {cwd:root,env:offlineEnv,encoding:'utf8',windowsHide:true}).trim(),
  tracked_changes:execFileSync('git',['status','--porcelain','--untracked-files=no'], {cwd:root,env:offlineEnv,encoding:'utf8',windowsHide:true}).trim() !== '',
  checkpoints:[], recovery:[], resources:[], warnings:[], transfers:[]};
const save = () => {
  report.resource_summary = summarizeResources(report.resources);
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
};
save();
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => {
  report.status = 'interrupted'; report.finished_at = new Date().toISOString(); save();
});
const records = [];
const fields = ['genesis','height','tip','chainwork','state_root','next_target','next_work','last_timestamp'];
const head = status => Object.fromEntries(fields.map(field => [field,status[field]]));
let lastSample = -Infinity;

function fixture(name, bootstrap = [], miner = spec.miner) {
  const specFile = resolve(directory, `${name}-spec.json`), data = resolve(directory,name);
  writeFileSync(specFile, JSON.stringify({...spec, bootstrap, miner}));
  execFileSync(binary, ['init-node',specFile,data], {cwd:root,env:offlineEnv,windowsHide:true,stdio:'pipe',timeout:10000});
  const configFile = resolve(data,'node.json');
  const config = JSON.parse(readFileSync(configFile));
  config.tick_ms = 20; config.hashes_per_tick = 4096; config.network.sync_ms = 100;
  writeFileSync(configFile, JSON.stringify(config));
  const record = {name, data, configFile, config, token:randomBytes(32).toString('hex'), active:false};
  records.push(record); return record;
}
async function start(record) {
  record.generation = (record.generation ?? 0) + 1;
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
    entry.nodes = await Promise.all(current.map(async record => {
      const state = await status(record);
      return {name:record.name,generation:record.generation,pid:record.process.child.pid,
        height:state.height,pending:state.pending,
        rss_bytes:memory.get(record.process.child.pid),database_bytes:statSync(resolve(record.data,'chain.redb')).size};
    }));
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
async function settled(source) {
  return waitFor('paused miners converge', async () => {
    const snapshots = await Promise.all(records.filter(r => r.active).map(status));
    if (!snapshots.every(s => JSON.stringify(head(s)) === JSON.stringify(head(snapshots[0])))) return false;
    return status(source);
  });
}
async function checkRewards(expected) {
  for (const record of records.filter(r => r.active)) {
    const monetary = await ok(record,'/v1/monetary');
    assert.equal(monetary.minted, expected.minted);
    assert.equal(monetary.locked, expected.locked);
    const accounts = expected.accounts ?? [{address:spec.miner,balance:expected.balance,locked_rewards:expected.locked,nonce:'0'}];
    for (const expectedAccount of accounts) {
      const account = await ok(record,`/v1/accounts/${expectedAccount.address}`);
      for (const field of ['balance','locked_rewards','nonce']) assert.equal(account[field],expectedAccount[field]);
    }
  }
}

let pendingTransfer;
async function traffic(source, ingress, current, acceptNew = true) {
  if (!transfers) return;
  if (pendingTransfer) {
    const response = await request(source.origin,source.token,`/v1/transactions/${pendingTransfer.id}`);
    assert.ok([200,404,429].includes(response.status));
    if (response.status !== 200 || response.body.status !== 'confirmed' || BigInt(response.body.confirmations) < 3n) return;
    pendingTransfer.observed_height = response.body.height;
    pendingTransfer = null;
  }
  const index = report.transfers.length;
  if (!acceptNew || (!minutes && index >= 10) || BigInt(current.height) < 105n + BigInt(index)*3n) return;
  assert.ok(index < 2000,'Duration fixture transaction budget exceeded');
  const account = await ok(source,`/v1/accounts/${senderKey.address}`);
  if (BigInt(account.nonce) !== BigInt(index)) return; // Wait out any transient reorganization.
  const value = 100000000n + BigInt(index), fee = 11n + BigInt(index);
  assert.ok(BigInt(account.balance) >= value+fee,'Expected mature rewards before transfer');
  const tx = signTransfer(senderKey,spec.chain_id,recipientKey.address,value,fee,account.nonce);
  const id = transactionId(tx);
  // Submit once via the other miner; subsequent reads follow the ID, never resend blindly.
  const response = await request(ingress.origin,ingress.token,'/v1/transactions','POST',tx);
  assert.equal(response.status,202,JSON.stringify(response.body));
  assert.equal(response.body.id,id);
  pendingTransfer = {id,nonce:tx.nonce,amount:tx.amount,fee:tx.fee,submitted_at_height:current.height};
  report.transfers.push(pendingTransfer); save();
}
async function checkTransfers(expected) {
  if (minutes) assert.ok(report.transfers.length >= 10,'Too few transfers for duration check');
  else assert.equal(report.transfers.length,10,'Not all planned transfers were submitted');
  assert.deepEqual(expected.transactions.map(tx => tx.id).sort(),report.transfers.map(tx => tx.id).sort());
  assert.ok(BigInt(expected.matured_fees) > 0n,'No transaction fee matured');
  for (const miner of [senderKey.address,peerKey.address]) assert.ok(expected.miner_blocks[miner] > 0,'Both miners must contribute');
  for (const record of records.filter(r => r.active)) {
    for (const transfer of expected.transactions) {
      const found = await ok(record,`/v1/transactions/${transfer.id}`);
      assert.equal(found.status,'confirmed'); assert.equal(found.height,transfer.height);
      assert.equal(found.transaction.id,transfer.id);
    }
  }
}

async function checkpoint(source, late, genesis, phase, epoch) {
  await control(source,false);
  if (transfers && late) await control(late,false);
  const frozen = await settled(source);
  await delay(1100);
  assert.deepEqual(head(await status(source)),head(frozen), 'Mining changed after Stop');
  const sync = await synchronized(source,frozen);
  const ledger = transfers ? new TransferAudit(spec.chain_id,[senderKey.address,peerKey.address],new Set(report.transfers.map(tx => tx.id))) : undefined;
  const audit = await auditChain(height => ok(source,`/v1/blocks/${height}`), frozen, spec, genesis, ledger);
  if (epoch) assert.ok(audit.boundaries.length >= epoch);
  await checkRewards(audit.rewards);
  report.checkpoints.push({phase,epoch:epoch ?? null,...sync,audit});
  await sample(true); save();
  return {frozen,audit};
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
    if (transfers && late) await control(late,true);
    let milestone = 0n;
    await waitFor(`epoch ${epoch}`, async () => {
      const current = await status(source);
      await traffic(source,late,current);
      await sample();
      if (BigInt(current.height) >= milestone + 15n) {
        milestone = BigInt(current.height);
        console.log(`Epoch ${epoch}/${epochs}: height ${current.height}, next work ${current.next_work}`);
      }
      return BigInt(current.height) >= desired;
    }, 180000);
    const {frozen,audit} = await checkpoint(source,late,initial.genesis,'epoch',epoch);
    if (epoch === 1) {
      await stop(observer); // It misses the next entire epoch while the late node follows.
      late = fixture('late',[seed],transfers ? peerKey.address : spec.miner); await start(late);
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
  if (minutes) {
    const deadline = started + minutes * 60000;
    report.duration_phase = {started_at:new Date().toISOString(),start_height:(await status(source)).height};
    await control(source,true); await control(late,true);
    let lastProgress = -Infinity;
    while (performance.now() < deadline) {
      alive();
      const current = await status(source);
      await traffic(source,late,current); await sample();
      if (performance.now() - lastProgress >= 30000) {
        console.log(`Duration: ${Math.round((performance.now()-started)/1000)}s, height ${current.height}, transfers ${report.transfers.length}`);
        lastProgress = performance.now();
      }
      await delay(250);
    }
    report.duration_phase.submissions_stopped_at = new Date().toISOString();
    // No new sends after the duration window. Keep mining until the last
    // accepted payment has three observed confirmations, with a bounded drain.
    await waitFor('final transfer confirmations',async () => {
      const current = await status(source);
      await traffic(source,late,current,false);
      report.duration_phase.last_observed_height = current.height;
      report.duration_phase.pending_transfer_id = pendingTransfer?.id ?? null;
      await sample();
      return !pendingTransfer;
    },drainSeconds * 1000);
    report.duration_phase.drained_at = new Date().toISOString();
    await checkpoint(source,late,initial.genesis,'duration');
  }
  // Reopen every persisted database, including the late joiner, at the final tip.
  const final = await status(source);
  if (transfers) await checkTransfers(report.checkpoints.at(-1).audit.rewards);
  for (const record of records) await stop(record);
  for (const record of records) {
    await start(record);
    assert.deepEqual(head(await status(record)),head(final));
    assert.equal((await ok(record,'/v1/mining')).enabled,false);
  }
  await checkRewards(report.checkpoints.at(-1).audit.rewards);
  if (transfers) await checkTransfers(report.checkpoints.at(-1).audit.rewards);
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
