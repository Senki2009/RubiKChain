// Disposable node and GPU worker, for both consensus header formats.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { runWorker } from './cpu-worker.mjs';
import { searchCuda } from './cuda-worker.mjs';
import { workerFixture, request } from './lib/worker-fixture.mjs';

for(const timed of [false,true]) {
  const fixture=workerFixture({timed}), node=await fixture.start();
  try {
    const initial=await request(node.origin,fixture.token,'/v1/mining/jobs','POST',{});
    assert.equal(initial.status,200);
    let checks=0, stop;
    const stopped=await searchCuda(initial.body,async()=>{
      if(++checks===1) {
        stop=delay(25).then(async()=>{
          const response=await request(node.origin,fixture.token,'/v1/mining','POST',{enabled:false});
          assert.equal(response.status,200);
        });
        return true;
      }
      await stop;
      return (await request(node.origin,fixture.token,`/v1/mining/jobs/${initial.body.job_id}`)).status===200;
    });
    assert.equal(stopped.cancelled,true);
    await stop;
    assert.equal((await request(node.origin,fixture.token,'/v1/status')).body.height,'0');
    assert.equal((await request(node.origin,fixture.token,'/v1/mining','POST',{enabled:true})).status,200);
    await runWorker({origin:node.origin,token:fixture.token,once:true,signal:AbortSignal.timeout(15000),searchJob:searchCuda});
    const status=await request(node.origin,fixture.token,'/v1/status');
    const control=await request(node.origin,fixture.token,'/v1/mining');
    const account=await request(node.origin,fixture.token,`/v1/accounts/${fixture.spec.miner}`);
    assert.equal(status.status,200); assert.equal(status.body.height,'1');
    assert.equal(control.body.external_blocks_accepted,'1'); assert.equal(control.body.telemetry.attempts,'0');
    assert.equal(account.body.locked_rewards,'1000000000');
    console.log(`CUDA WORKER PASSED: ${timed?'timed':'legacy'} block and locked reward`);
  } finally {await node.stop();}
}
