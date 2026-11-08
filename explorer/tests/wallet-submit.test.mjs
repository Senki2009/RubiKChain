import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, sign } from 'node:crypto';
import { inspectSigned, prepareTransfer, submitTransfer } from '../src/lib/wallet-submit.ts';
import { signedTransferSchema } from '../src/lib/wallet-transfer.ts';
const sender = '8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c', recipient = 'b'.repeat(64), tip = 'c'.repeat(64);
const draft = {format:'rubik-transfer-request-v1',genesis:tip,chain_id:'2026110301',sender,recipient,amount:'123456789',fee:'1',nonce:'0'};
const key = createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,1)]),format:'der',type:'pkcs8'});
const le = s => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(s)); return b; };
const bytes = Buffer.concat([Buffer.from('rubik/tx/v1'),le(draft.chain_id),Buffer.from(sender,'hex'),Buffer.from(recipient,'hex'),le(draft.amount),le(draft.fee),le(draft.nonce)]);
const { format, genesis, ...fields } = draft;
const signed = {...fields,signature:sign(null,bytes,key).toString('hex')};
const id = inspectSigned(draft,signed).id;
const snap = {tip,tip_height:'120'};
function mock({nonce='0',balance='200000000',pending=false,truncated=false,wrongGenesis=false,receipt='good',existing=false}={}) {
  let posts = 0;
  const fetcher = async (url, init) => {
    const path = new URL(url).pathname;
    if (init?.method === 'POST') {
      posts++; assert.equal(JSON.parse(init.body).signature,signed.signature);
      if (receipt === 'timeout') throw Error('timeout');
      return Response.json({id:receipt === 'bad' ? recipient : id,status:'pending'},{status:202});
    }
    if (path === '/v1/status') return Response.json({chain_id:draft.chain_id,genesis:wrongGenesis?recipient:tip,height:'120',tip,chainwork:'123',state_root:tip,difficulty_bits:8,pending:pending?1:0,peers:0});
    if (path === '/v1/monetary') return Response.json({...snap,policy:'rubik_coin_v1',asset:'RubikCoin',decimals:8,maturity:'100'});
    if (path === `/v1/accounts/${sender}`) return Response.json({...snap,address:sender,exists:true,balance,locked_rewards:'0',nonce});
    if (path === `/v1/accounts/${sender}/transactions`) return Response.json({...snap,address:sender,snapshot:tip,snapshot_height:'120',items:[],next_cursor:null});
    if (path === '/v1/mempool') return Response.json({...snap,items:pending||truncated?[{...signed,id}]:[],total:truncated?21:pending?1:0,truncated,bytes:'200'});
    if (path === `/v1/transactions/${id}`) return existing ? Response.json({...snap,transaction:{...signed,id},status:'pending'}) : new Response('',{status:404});
    throw Error(`Unexpected ${path}`);
  };
  return {fetcher,posts:()=>posts};
}
test('verifies exact Ed25519 bytes, rejects altered signed fields and private-key objects', () => {
  assert.match(id,/^[a-f0-9]{64}$/);
  assert.throws(()=>inspectSigned(draft,{...signed,amount:'1'}),/не соответствует/);
  assert.throws(()=>inspectSigned(draft,{...signed,signature:'0'.repeat(128)}),/недействительна/);
  assert.throws(()=>signedTransferSchema.parse({...signed,private_key:'secret'}));
  assert.throws(()=>inspectSigned({...draft,fee:'0'},{...signed,fee:'0'}));
});
test('preparation requires fresh balance, complete mempool and no outgoing reservations',async()=>{
  assert.deepEqual(await prepareTransfer({sender,recipient,amount:draft.amount,fee:'1'},mock()),draft);
  for (const settings of [{pending:true},{truncated:true},{balance:'1'}]) {
    await assert.rejects(prepareTransfer({sender,recipient,amount:draft.amount,fee:'1'},mock(settings)));
  }
  await assert.rejects(prepareTransfer({sender,recipient,amount:'18446744073709551615',fee:'1'},mock()));
});
test('submission checks network and nonce before POST; known transactions are not resubmitted',async()=>{
  for (const settings of [{nonce:'1'},{wrongGenesis:true},{balance:'1'},{pending:true},{truncated:true}]) {
    const m=mock(settings); await assert.rejects(submitTransfer(draft,signed,m)); assert.equal(m.posts(),0);
  }
  const known=mock({existing:true});
  assert.deepEqual(await submitTransfer(draft,signed,known),{id,status:'pending'}); assert.equal(known.posts(),0);
});
test('receipt matches locally computed ID, unknown outcome never retries automatically',async()=>{
  for (const receipt of ['good','bad','timeout']) {
    const m=mock({receipt}); const result=await submitTransfer(draft,signed,m);
    assert.deepEqual(result,{id,status:receipt==='good'?'pending':'unknown'}); assert.equal(m.posts(),1);
  }
});
