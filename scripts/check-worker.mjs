// Isolated legacy/timed HTTP integration; does not read the operator's wallet or DB.
import assert from 'node:assert/strict';
import { runWorker } from './cpu-worker.mjs';
import { workerFixture, request } from './lib/worker-fixture.mjs';

for (const timed of [false, true]) {
  const fixture = workerFixture({timed});
  const node = await fixture.start();
  try {
    const {origin} = node, {token, spec} = fixture;
    await runWorker({origin,token,once:true,signal:AbortSignal.timeout(15000)});
    const status = await request(origin,token,'/v1/status');
    assert.equal(status.status,200); assert.equal(status.body.height,'1');
    const control = await request(origin,token,'/v1/mining');
    assert.equal(control.status,200);
    assert.equal(control.body.external_blocks_accepted,'1');
    assert.equal(control.body.telemetry.attempts,'0');
    const account = await request(origin,token,`/v1/accounts/${spec.miner}`);
    assert.equal(account.status,200); assert.equal(account.body.locked_rewards,'1000000000');
    console.log(`WORKER CHECK PASSED: ${timed ? 'timed' : 'legacy header'} RubikCoin, HTTP job, independent SHA-256, accepted block and locked reward.`);
  } finally { await node.stop(); }
}
