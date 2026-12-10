// Independent BigInt checks for bounded RubikCoin fixtures, with optional full ledger replay.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const targetHex = q => ((q << 192n) - 1n).toString(16).padStart(64, '0');
export function retarget(q, elapsed) {
  const bounded = elapsed < 900n ? 900n : elapsed > 14400n ? 14400n : elapsed;
  const next = q * bounded / 3600n;
  return next < 1n << 40n ? 1n << 40n : next > 1n << 63n ? 1n << 63n : next;
}
export function rewardsAt(height) {
  assert.ok(height >= 0n && height < 2100000n, 'Fixture must stay before first halving');
  const matured = height > 100n ? height - 100n : 0n;
  return {minted:(height * 1000000000n).toString(),
    balance:(matured * 1000000000n).toString(),
    locked:((height - matured) * 1000000000n).toString()};
}
export function timedBlockId(block) {
  const integer = value => {
    assert.match(value, /^(0|[1-9][0-9]*)$/);
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64LE(BigInt(value));
    return bytes;
  };
  const hash = value => { assert.match(value, /^[0-9a-f]{64}$/); return Buffer.from(value, 'hex'); };
  return createHash('sha256').update(Buffer.concat([
    Buffer.from('rubik/block/timed/v1'), integer(block.chain_id), integer(block.height),
    hash(block.parent), hash(block.miner), integer(block.transaction_count),
    hash(block.transaction_root), hash(block.state_root), hash(block.target),
    integer(block.nonce), integer(block.timestamp),
  ])).digest('hex');
}

export async function auditChain(readBlock, status, spec, genesis, ledger) {
  assert.equal(status.difficulty_policy, 'epoch_60_v1');
  assert.equal(status.genesis, genesis);
  if (ledger) assert.equal(ledger.genesis(spec),genesis);
  let q = 1n << BigInt(64 - spec.difficulty_bits), work = 0n;
  let epochStart = BigInt(spec.timing.genesis_time), last = epochStart, parent = genesis;
  const boundaries = [];
  let stateRoot;
  for (let height = 1n; height <= BigInt(status.height); height++) {
    const block = await readBlock(height);
    const time = BigInt(block.timestamp);
    assert.equal(block.height, height.toString());
    assert.equal(block.chain_id, spec.chain_id);
    if (!ledger) assert.equal(block.miner, spec.miner);
    assert.equal(block.parent, parent);
    assert.equal(block.target, targetHex(q));
    assert.equal(block.id, timedBlockId(block), `Header hash at ${height}`);
    assert.ok(block.id <= block.target, `PoW at ${height}`);
    assert.ok(time > last, `Timestamp order at ${height}`);
    if (ledger) assert.equal(block.state_root,ledger.apply(block),`State commitment at ${height}`);
    else {
      assert.equal(block.transaction_count, '0');
      assert.deepEqual(block.transactions, []);
      assert.equal(block.transaction_root, createHash('sha256').update('rubik/empty/v1').digest('hex'));
    }
    work += (1n << 64n) / q; // The boundary block contributes old-target work.
    if (height % 60n === 0n) {
      const old = q;
      q = retarget(q, time - epochStart);
      boundaries.push({height:height.toString(), elapsed_seconds:(time - epochStart).toString(),
        old_target:targetHex(old), next_target:targetHex(q), chainwork:work.toString()});
      epochStart = time;
    }
    parent = block.id; last = time; stateRoot = block.state_root;
  }
  assert.equal(status.tip, parent);
  assert.equal(status.chainwork, work.toString());
  assert.equal(status.next_target, targetHex(q));
  assert.equal(status.next_work, ((1n << 64n) / q).toString());
  assert.equal(status.last_timestamp, last.toString());
  if (stateRoot) assert.equal(status.state_root, stateRoot);
  return {height:status.height, chainwork:work.toString(), boundaries, rewards:ledger ? ledger.summary() : rewardsAt(BigInt(status.height))};
}
