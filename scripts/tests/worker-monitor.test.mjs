import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkerMonitor, workerError } from '../lib/worker-monitor.mjs';

test('monitor stores allowlisted IPC state and cannot revive a failed worker', () => {
  const dir = mkdtempSync(join(tmpdir(),'rubik-monitor-')), file = join(dir,'state.json');
  try {
    const monitor = createWorkerMonitor(file,'cuda','http://127.0.0.1:42021');
    const read = () => JSON.parse(readFileSync(file));
    assert.equal(read().phase,'starting');
    monitor.receive({type:'rubik-worker-status',phase:'computing',error:null,token:'must-not-be-written'});
    assert.equal(read().phase,'computing');
    assert.equal(read().token,undefined);
    monitor.receive({type:'rubik-worker-status',phase:'failed',error:'arbitrary secret text'});
    assert.equal(read().phase,'computing');
    monitor.receive({type:'rubik-worker-status',phase:'failed',error:'computation'});
    monitor.fail();
    monitor.receive({type:'rubik-worker-status',phase:'waiting',error:null});
    assert.equal(read().phase,'failed');
    assert.equal(read().error,'computation');
    monitor.pauseFailed();
    assert.equal(read().error,'pause_failed');
    monitor.stop();
    assert.equal(read().phase,'stopped');
    assert.equal(read().error,null);
    assert.equal(workerError(Error('CUDA computation failed: private detail')),'computation');
    assert.equal(workerError(Error('Solution outcome unconfirmed for block abc')),'submission_unconfirmed');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
