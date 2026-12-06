// Compare every GPU digest to Node's CPU SHA-256, without a running node or keys.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withoutMiningToken } from './lib/worker-env.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const runner = resolve(root, 'target/cuda-hash.exe');
const kernel = resolve(root, 'gpu/cuda/kernel.cu');
const env = withoutMiningToken();
function fixture(timed) {
  const domain = Buffer.from(timed ? 'rubik/block/timed/v1' : 'rubik/block/v1');
  const header = Buffer.alloc(timed ? 220 : 206);
  domain.copy(header); header.writeBigUInt64LE(7n, domain.length); header.writeBigUInt64LE(1n, domain.length+8);
  for (const [index,value] of [[16,1],[48,2],[88,3],[120,4],[152,15]]) Buffer.alloc(32,value).copy(header,domain.length+index);
  header.writeBigUInt64LE(42n, domain.length+184);
  if (timed) header.writeBigUInt64LE(1800000000n,domain.length+192);
  return header;
}
function check(header, start, count, golden) {
  const run=spawnSync(runner,[kernel,header.toString('hex'),start.toString(),String(count)], {env,encoding:'utf8',maxBuffer:count*64+4096,timeout:45000,windowsHide:true});
  if (run.error) throw run.error;
  assert.equal(run.status,0,run.stderr);
  const digests=run.stdout.trim(); assert.match(digests,/^[0-9a-f]+$/); assert.equal(digests.length,count*64);
  const offset=header.length===206?198:204;
  for(let i=0;i<count;i++) {
    header.writeBigUInt64LE(start+BigInt(i),offset);
    const expected=createHash('sha256').update(header).digest('hex');
    assert.equal(digests.slice(i*64,i*64+64),expected,`nonce ${start+BigInt(i)}`);
    if(i===0 && golden) assert.equal(expected,golden);
  }
  console.log(`Verified ${count} GPU hashes: ${header.length}-byte header, start ${start}`);
}
for (const [timed,golden] of [[false,'9362cd55e19842f393448ae2060b34aaf37d19ad1c40168d6097543264eeb7a9'],
  [true,'5d3a803d9d0e2459871f9e6021d4086296263567a106eb85adcefca75c32f220']]) {
  check(fixture(timed),42n,257,golden);
  const header=fixture(timed), domain=timed?20:14;
  randomBytes(header.length-domain).copy(header,domain);
  check(header,0n,65536);
  check(header,(1n<<64n)-129n,129);
}
const invalid=spawnSync(runner,[kernel,fixture(false).toString('hex'),'18446744073709551615','2'],{env,encoding:'utf8',timeout:45000,windowsHide:true});
if (invalid.error) throw invalid.error;
assert.equal(invalid.status,1,invalid.stderr);
assert.match(invalid.stderr,/Invalid range/);
console.log('CUDA HASH CHECK PASSED: exact fixed vectors, full nonce ranges and u64 boundary.');
