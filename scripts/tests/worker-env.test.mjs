import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { withoutMiningToken } from '../lib/worker-env.mjs';

test('offline subprocesses cannot inherit the mining capability, including mixed-case names', () => {
  const source = { ...process.env, RUBIK_MINING_CONTROL_TOKEN: 'test-only-capability',
    rubik_mining_control_token: 'test-only-lowercase', Rubik_Mining_Control_Token: 'test-only-mixed',
    RUBIK_ENV_TEST_MARKER: 'preserved' };
  const original = { ...source };
  const env = withoutMiningToken(source);
  assert.deepEqual(source, original, 'do not remove the capability from the worker itself');
  for (const [key, value] of Object.entries(source)) {
    if (key.toUpperCase() === 'RUBIK_MINING_CONTROL_TOKEN') assert.ok(!(key in env));
    else assert.equal(env[key], value);
  }
  const output = execFileSync(process.execPath, ['-e', `
    console.log(JSON.stringify({
      capabilityPresent: Object.keys(process.env).some(key => key.toUpperCase() === 'RUBIK_MINING_CONTROL_TOKEN'),
      marker: process.env.RUBIK_ENV_TEST_MARKER
    }));
  `], { env, encoding: 'utf8', windowsHide: true, timeout: 5000 });
  assert.deepEqual(JSON.parse(output), { capabilityPresent: false, marker: 'preserved' });
});
