// Isolated legacy/timed HTTP integration; does not read the operator's wallet or DB.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { runWorker } from './cpu-worker.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const binary = resolve(root, `target/debug/rubik-node${process.platform === 'win32' ? '.exe' : ''}`);
mkdirSync(resolve(root, 'target'), {recursive:true});
for (const timed of [false, true]) {
  const path = mkdtempSync(resolve(root, 'target/worker-check-'));
  const spec = { chain_id:'91', difficulty_bits:4, monetary_policy:'rubik_coin_v1', allocations:[], miner:'03'.repeat(32),
    mining:true, mining_backend:'external', listen:'/ip4/127.0.0.1/tcp/0', bootstrap:[], api_listen:'127.0.0.1:0',
    ...(timed ? {timing:{genesis_time:Math.floor(Date.now()/1000)-1}} : {}) };
  writeFileSync(resolve(path, 'spec.json'), JSON.stringify(spec));
  const data = resolve(path, 'node');
  execFileSync(binary, ['init-node', resolve(path,'spec.json'), data], {windowsHide:true, stdio:'pipe'});
  const configFile = resolve(data, 'node.json');
  const config = JSON.parse(readFileSync(configFile)); config.network = null;
  writeFileSync(configFile, JSON.stringify(config));
  const token = randomBytes(32).toString('hex');
  const node = spawn(binary, ['run', configFile], {windowsHide:true, env:{...process.env,RUBIK_MINING_CONTROL_TOKEN:token}, stdio:['ignore','ignore','pipe']});
  let timer;
  const exited = new Promise(resolve => node.once('exit', resolve));
  try {
    const address = await new Promise((resolve, reject) => {
      let pending = '';
      timer = setTimeout(() => reject(Error('node startup timeout')), 10000);
      node.once('error', reject); node.once('exit', () => reject(Error('node exited before startup')));
      node.stderr.on('data', chunk => {
        pending += chunk.toString();
        const lines = pending.split('\n'); pending = lines.pop();
        for (const line of lines) { try { const log = JSON.parse(line); if (log.fields?.event === 'api_started') {clearTimeout(timer); resolve(log.fields.address);} } catch {} }
      });
    });
    const origin = `http://${address}`;
    const signal = AbortSignal.timeout(15000);
    await runWorker({origin,token,once:true,signal});
    const status = await (await fetch(`${origin}/v1/status`,{signal})).json();
    assert.equal(status.height,'1');
    const control = await (await fetch(`${origin}/v1/mining`,{headers:{Authorization:`Bearer ${token}`},signal})).json();
    assert.equal(control.external_blocks_accepted,'1');
    assert.equal(control.telemetry.attempts,'0');
    const account = await (await fetch(`${origin}/v1/accounts/${spec.miner}`,{signal})).json();
    assert.equal(account.locked_rewards,'1000000000');
    console.log(`WORKER CHECK PASSED: ${timed ? 'timed' : 'legacy header'} RubikCoin, HTTP job, independent SHA-256, accepted block and locked reward.`);
  } finally { clearTimeout(timer); node.kill('SIGTERM'); await exited; }
}
