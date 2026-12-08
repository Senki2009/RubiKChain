import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { auditChain, targetHex, retarget, rewardsAt, timedBlockId } from '../lib/timed-audit.mjs';

test('timed header reproduces the fixed vector also checked by Rust', () => {
  const block = {chain_id:'7', height:'1', parent:'01'.repeat(32), miner:'02'.repeat(32),
    transaction_count:'0', transaction_root:'03'.repeat(32), state_root:'04'.repeat(32),
    target:'0f'.repeat(32), nonce:'42', timestamp:'1800000000'};
  assert.equal(timedBlockId(block), '5d3a803d9d0e2459871f9e6021d4086296263567a106eb85adcefca75c32f220');
  assert.notEqual(timedBlockId({...block, timestamp:'1800000001'}), timedBlockId(block));
  assert.throws(() => timedBlockId({...block, nonce:'18446744073709551616'}));
  assert.throws(() => timedBlockId({...block, transaction_count:'18446744073709551616'}));
});
test('retarget clamps elapsed time and absolute target across multiple epochs', () => {
  let q = 1n << 60n;
  for (const expected of [58n, 56n, 54n]) {
    q = retarget(q, 60n);
    assert.equal(q, 1n << expected);
  }
  assert.equal(retarget(q, 999999n), 1n << 56n);
  assert.equal(retarget(1n << 40n, 1n), 1n << 40n);
  assert.equal(retarget(1n << 63n, 999999n), 1n << 63n);
  assert.equal((1n << 64n) / retarget(1n << 60n, 3599n), 16n);
  assert.equal((1n << 64n) / retarget(1n << 60n, 3601n), 15n);
});
test('rewards mature first at height 101 and conserve issuance', () => {
  for (const [height, balance, locked] of [[0n,0n,0n], [99n,0n,99n], [100n,0n,100n], [101n,1n,100n], [182n,82n,100n]]) {
    const value = rewardsAt(height);
    assert.equal(value.balance, (balance * 1000000000n).toString());
    assert.equal(value.locked, (locked * 1000000000n).toString());
    assert.equal(BigInt(value.balance) + BigInt(value.locked), BigInt(value.minted));
  }
  assert.throws(() => rewardsAt(2100000n));
});

test('chain audit rejects changed commitments, work and transaction contents', async () => {
  const genesis = 'ab'.repeat(32);
  const spec = {chain_id:'96', miner:'04'.repeat(32), difficulty_bits:1, timing:{genesis_time:1000}};
  const block = {chain_id:'96', height:'1', parent:genesis, miner:spec.miner, transaction_count:'0',
    transactions:[], transaction_root:createHash('sha256').update('rubik/empty/v1').digest('hex'),
    state_root:'cd'.repeat(32), target:targetHex(1n << 63n), timestamp:'1001', nonce:'0'};
  while (true) {
    block.id = timedBlockId(block);
    if (block.id <= block.target) break;
    block.nonce = (BigInt(block.nonce) + 1n).toString();
  }
  const status = {difficulty_policy:'epoch_60_v1', genesis, height:'1', tip:block.id,
    chainwork:'2', next_target:block.target, next_work:'2', last_timestamp:'1001', state_root:block.state_root};
  const audit = await auditChain(async () => block, status, spec, genesis);
  assert.equal(audit.rewards.minted,'1000000000');
  for (const edit of [{id:'00'.repeat(32)}, {parent:'ee'.repeat(32)}, {timestamp:'1000'},
    {state_root:'ee'.repeat(32)}, {target:'ff'.repeat(32)}, {transactions:[{}]}]) {
    await assert.rejects(auditChain(async () => ({...block,...edit}),status,spec,genesis));
  }
  for (const edit of [{chainwork:'3'}, {next_work:'1'}, {tip:genesis}, {state_root:genesis}]) {
    await assert.rejects(auditChain(async () => block,{...status,...edit},spec,genesis));
  }
});
