import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkerObservation } from '../src/lib/worker-observation.ts';
import { allowsMiningAccess } from '../src/lib/mining-access.ts';

test('worker observations distinguish current, stale, failed, missing and wrong-node reports', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rubik-worker-state-'));
  const file = join(dir, 'state.json'), node = 'http://127.0.0.1:42021', now = 20000;
  const value = {version:1, backend:'cuda', node, phase:'computing', updated_at:now, error:null};
  const observe = async patch => { await writeFile(file, JSON.stringify({...value,...patch})); return readWorkerObservation(file,node,now); };
  try {
    assert.equal((await readWorkerObservation(file,node,now)).phase, 'unavailable');
    assert.equal((await observe({})).phase, 'computing');
    assert.equal((await observe({updated_at:now-5001})).phase, 'stale');
    assert.equal((await observe({updated_at:now+1001})).phase, 'unavailable');
    assert.equal((await observe({node:'http://127.0.0.1:1'})).phase, 'unavailable');
    assert.equal((await observe({phase:'failed',error:'computation',updated_at:1})).phase, 'failed');
    for (const patch of [{phase:'failed'}, {error:'computation'}, {error:'secret arbitrary stderr'}, {backend:'gpu'}, {version:2}, {unexpected:'secret'}]) {
      assert.equal((await observe(patch)).phase, 'unavailable');
    }
    const result = await observe({});
    assert.equal('node' in result, false);
    await writeFile(file, 'a'.repeat(4097));
    assert.equal((await readWorkerObservation(file,node,now)).phase, 'unavailable');
    await writeFile(file, '{partial');
    assert.equal((await readWorkerObservation(file,node,now)).phase, 'unavailable');
  } finally { await rm(dir, {recursive:true,force:true}); }
});

test('local worker reads and mining writes reject hostile hosts and origins', () => {
  const origin = 'http://localhost:3000';
  const request = headers => new Request(origin, {headers:{host:'localhost:3000',...headers}});
  assert.equal(allowsMiningAccess(request({}),false,origin),true);
  assert.equal(allowsMiningAccess(request({origin}),true,origin),true);
  assert.equal(allowsMiningAccess(request({}),true,origin),false);
  for (const headers of [{host:'evil.invalid'}, {origin:'https://evil.invalid'}, {'sec-fetch-site':'cross-site'}]) {
    assert.equal(allowsMiningAccess(request(headers),false,origin),false);
  }
  assert.equal(allowsMiningAccess(request({}),false,'broken'),false);
});
