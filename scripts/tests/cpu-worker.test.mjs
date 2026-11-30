import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseJob, search, runWorker } from '../cpu-worker.mjs';

function fixture(timed = false) {
  const domain = Buffer.from(timed ? 'rubik/block/timed/v1' : 'rubik/block/v1');
  const header = Buffer.alloc(timed ? 220 : 206);
  domain.copy(header); header.writeBigUInt64LE(7n, domain.length); header.writeBigUInt64LE(1n, domain.length + 8);
  Buffer.alloc(32, 1).copy(header, domain.length + 16);
  Buffer.alloc(32, 2).copy(header, domain.length + 48);
  Buffer.alloc(32, 3).copy(header, domain.length + 88);
  Buffer.alloc(32, 4).copy(header, domain.length + 120);
  Buffer.alloc(32, 15).copy(header, domain.length + 152);
  const offset = domain.length + 184;
  header.writeBigUInt64LE(42n, offset);
  if (timed) header.writeBigUInt64LE(1800000000n, offset + 8);
  return { version: 1, algorithm: 'sha256', job_id: 'ab'.repeat(32), parent: '01'.repeat(32), miner: '02'.repeat(32), height: '1',
    header_hex: header.toString('hex'), nonce_offset: offset, nonce_start: '42', nonce_end: '65535', target: '0f'.repeat(32), expires_in_ms: '10000' };
}

test('legacy and timed exact header vectors and SHA-256 search', async () => {
  for (const timed of [false, true]) {
    const job = fixture(timed);
    const parsed = parseJob(job);
    const expected = timed ? '5d3a803d9d0e2459871f9e6021d4086296263567a106eb85adcefca75c32f220' : '9362cd55e19842f393448ae2060b34aaf37d19ad1c40168d6097543264eeb7a9';
    // Fixed vectors are also checked by the Rust node tests.
    assert.equal(createHash('sha256').update(parsed.header).digest('hex'), expected);
    const result = await search(job);
    parsed.header.writeBigUInt64LE(BigInt(result.nonce), parsed.offset);
    assert.equal(createHash('sha256').update(parsed.header).digest('hex'), result.block_id);
    assert.ok(Buffer.compare(Buffer.from(result.block_id, 'hex'), parsed.target) <= 0);
    assert.equal(result.attempts, Number(BigInt(result.nonce) - parsed.start + 1n));
  }
});
test('malformed jobs, wrong layout and unsafe endpoint are rejected; cancelled jobs do no work', async () => {
  const job = fixture();
  for (const edit of [{nonce_start: 42}, {nonce_start:'-1'}, {nonce_end:'18446744073709551616'}, {nonce_end:'999999'}, {nonce_offset:0}, {expires_in_ms:'10001'}, {target:'ff'.repeat(32)}, {header_hex:job.header_hex+'0'}]) {
    assert.throws(() => parseJob({...job, ...edit}));
  }
  assert.deepEqual(await search(job, async () => false), { attempts: 0, cancelled: true });
  await assert.rejects(runWorker({origin:'https://example.invalid',token:'a'.repeat(64),once:true}), /loopback/);
});
