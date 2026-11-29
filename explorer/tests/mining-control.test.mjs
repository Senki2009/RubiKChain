import test from 'node:test';
import assert from 'node:assert/strict';
import { miningCommand, miningState, miningTelemetry } from '../src/lib/mining-control.ts';
test('mining commands validate bounded settings and reject empty/unknown commands', () => {
  for (const command of [{}, { enabled: 'yes' }, { tick_ms: 9 }, { tick_ms: 60001 }, { hashes_per_tick: 0 }, { hashes_per_tick: 4097 }, { tick_ms: 1.5 }, { gpu: true }]) assert.equal(miningCommand.safeParse(command).success, false);
  for (const command of [{ enabled: false }, { tick_ms: 10, hashes_per_tick: 4096 }, { tick_ms: 60000, hashes_per_tick: 1 }]) assert.equal(miningCommand.safeParse(command).success, true);
  assert.equal(miningState.safeParse({ enabled: true, miner: 'ab'.repeat(32), backend: 'cpu', tick_ms: 1000, hashes_per_tick: 256 }).success, true);
  assert.equal(miningState.safeParse({ enabled: true, miner: 'ab'.repeat(32), backend: 'gpu', tick_ms: 1000, hashes_per_tick: 256 }).success, false);
});
test('mining telemetry preserves exact counters and validates rate and time consistency', () => {
  const value = {attempts:'9007199254740993', blocks_found:'1', uptime_ms:'2000', enabled_ms:'1000', average_hps:'9007199254740993'};
  assert.deepEqual(miningTelemetry.parse(value), value);
  for (const change of [{attempts:5}, {enabled_ms:'3000'}, {average_hps:'3'}, {blocks_found:'9007199254740994'}, {attempts:'-1'}, {attempts:'not-a-number'}, {enabled_ms:'1.5'}, {average_hps:'Infinity'}, {uptime_ms:'01'}, {attempts:(1n << 128n).toString()}]) assert.equal(miningTelemetry.safeParse({...value,...change}).success, false);
  assert.equal(miningTelemetry.safeParse({attempts:'0',blocks_found:'0',uptime_ms:'100',enabled_ms:'0',average_hps:null}).success, true);
});
