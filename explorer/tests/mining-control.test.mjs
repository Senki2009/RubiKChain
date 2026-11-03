import test from 'node:test';
import assert from 'node:assert/strict';
import { miningCommand, miningState } from '../src/lib/mining-control.ts';
test('mining commands validate bounded settings and reject empty/unknown commands', () => {
  for (const command of [{}, { enabled: 'yes' }, { tick_ms: 9 }, { tick_ms: 60001 }, { hashes_per_tick: 0 }, { hashes_per_tick: 4097 }, { tick_ms: 1.5 }, { gpu: true }]) assert.equal(miningCommand.safeParse(command).success, false);
  for (const command of [{ enabled: false }, { tick_ms: 10, hashes_per_tick: 4096 }, { tick_ms: 60000, hashes_per_tick: 1 }]) assert.equal(miningCommand.safeParse(command).success, true);
  assert.equal(miningState.safeParse({ enabled: true, miner: 'ab'.repeat(32), backend: 'cpu', tick_ms: 1000, hashes_per_tick: 256 }).success, true);
  assert.equal(miningState.safeParse({ enabled: true, miner: 'ab'.repeat(32), backend: 'gpu', tick_ms: 1000, hashes_per_tick: 256 }).success, false);
});
