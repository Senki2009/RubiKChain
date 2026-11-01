import { test } from 'node:test';
import assert from 'node:assert/strict';
import {parseStatus,parsePage,parseTransaction,request,isHeight,isHash} from '../src/lib/node-api.ts';
const hash='a'.repeat(64);
const status={chain_id:'42',genesis:hash,height:'9007199254740993',tip:hash,chainwork:'340282366920938463463374607431768211455',state_root:hash,difficulty_bits:4,pending:0,peers:0};
const tx={id:hash,chain_id:'42',sender:hash,recipient:hash,amount:'18446744073709551615',fee:'1',nonce:'0',signature:'b'.repeat(128)};
test('preserves integers above JS safe range and rejects lossy/malformed responses',()=>{
 assert.equal(parseStatus(status).height,'9007199254740993');
 for(const bad of [9007199254740993,'01','-1','18446744073709551616']) assert.throws(()=>parseStatus({...status,height:bad}));
 assert.throws(()=>parseStatus({...status,tip:'bad'}));
 assert.equal(isHeight('18446744073709551615'),true);assert.equal(isHeight('18446744073709551616'),false);assert.equal(isHash(hash),true);
});
test('checks pagination and confirmation consistency',()=>{
 assert.deepEqual(parsePage({tip:hash,tip_height:'0',items:[],next_before:null}).items,[]);
 assert.throws(()=>parsePage({tip:hash,tip_height:'1',items:[],next_before:'1'}));
 assert.equal(parseTransaction({tip:hash,tip_height:'3',transaction:tx,status:'confirmed',block:hash,height:'2',confirmations:'2'}).transaction.amount,tx.amount);
 assert.throws(()=>parseTransaction({tip:hash,tip_height:'3',transaction:tx,status:'confirmed',block:hash,height:'2',confirmations:'9'}));
});
test('fetch disables caching, validates JSON and maps missing/busy/offline',async()=>{
 let options;
 const ok=await request('/v1/status',parseStatus,{fetcher:async(_url,opts)=>{options=opts;return Response.json(status);}});
 assert.equal(ok.ok,true);assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
 for(const [code,kind] of [[404,'missing'],[429,'busy'],[503,'busy'],[500,'invalid']]) {
  const result=await request('/v1/status',parseStatus,{fetcher:async()=>new Response('',{status:code})});assert.equal(result.kind,kind);
 }
 assert.equal((await request('/v1/status',parseStatus,{fetcher:async()=>Response.json({height:42})})).kind,'invalid');
 assert.equal((await request('/v1/status',parseStatus,{fetcher:async()=>{throw new Error('connection refused')}})).kind,'offline');
});
test('bounds body and request duration and rejects credential-bearing destinations',async()=>{
 assert.equal((await request('/v1/status',parseStatus,{base:'http://user:password@localhost'})).kind,'invalid');
 const oversized=await request('/v1/status',parseStatus,{fetcher:async()=>new Response(' '.repeat(2*1024*1024+1))});assert.equal(oversized.ok,false);
 const expired=await request('/v1/status',parseStatus,{timeout:10,fetcher:(_url,opts)=>new Promise((_resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(new Error('timeout'))))});assert.equal(expired.kind,'offline');
});
