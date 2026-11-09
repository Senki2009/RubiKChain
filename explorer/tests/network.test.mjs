import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNetwork, parseMonetary, assetAmount, readNetwork } from '../src/lib/network.ts';
import { parseStatus, parseAccount, parseBlock } from '../src/lib/node-api.ts';
import { demoRead } from '../src/lib/demo.ts';
const status = demoRead('/v1/status');
const money = {tip:status.tip,tip_height:status.height,policy:'rubik_coin_v1',asset:'RubikCoin',decimals:8,max_supply:'4200000000000000',minted:'24000000000',locked:'24000000000',next_subsidy:'1000000000',maturity:'100',halving_interval:'2100000'};
test('RubikCoin formatting preserves atoms and requires matching identity',()=>{
  const n=parseNetwork({status,monetary:money});
  assert.equal(assetAmount('9007199254740993',n,{chainId:'42'}),'90,071,992.54740993 RubikCoin');
  assert.equal(assetAmount('1',n,{tip:status.tip}),'0.00000001 RubikCoin');
  assert.equal(assetAmount('1',n,{chainId:'43'}),'1 base units');
  assert.equal(assetAmount('1',n,{tip:'0'.repeat(64)}),'1 base units');
  assert.equal(assetAmount('1',undefined,{chainId:'42'}),'1 base units');
  assert.throws(()=>parseMonetary({...money,minted:'4200000000000001'}));
  assert.throws(()=>parseMonetary({...money,locked:'24000000001'}));
  assert.throws(()=>parseMonetary({...money,decimals:18}));
});
test('timed status parses exact work and rejects misleading timing metadata',()=>{
  const timed={...status,difficulty_policy:'epoch_60_v1',last_timestamp:'1800000000',target_block_seconds:60};
  assert.equal(parseStatus(timed).next_work,'16');
  assert.deepEqual(parseStatus(parseStatus(timed)),parseStatus(timed));
  assert.deepEqual(parseNetwork(parseNetwork({status,monetary:money})),parseNetwork({status,monetary:money}));
  assert.throws(()=>parseStatus({...timed,next_work:'17'}));
  assert.throws(()=>parseStatus({...timed,last_timestamp:null}));
  assert.throws(()=>parseStatus({...timed,target_block_seconds:30}));
  const block=demoRead('/v1/blocks/23');
  assert.equal(parseBlock({...block,timestamp:'1800000000'}).timestamp,'1800000000');
  assert.throws(()=>parseBlock({...block,timestamp:1800000000}));
  assert.equal(parseAccount({...demoRead('/v1/accounts/'+'a'.repeat(64)),locked_rewards:'9007199254740993'}).locked_rewards,'9007199254740993');
});
test('network reads never join metadata from different tips or mask errors with coin units',async()=>{
  const fetcher=async url=>Response.json(new URL(url).pathname==='/v1/status'?status:money);
  assert.equal((await readNetwork({fetcher})).ok,true);
  const mismatch=await readNetwork({fetcher:async url=>Response.json(new URL(url).pathname==='/v1/status'?status:{...money,tip:'0'.repeat(64)})});
  assert.equal(mismatch.ok,false);
  assert.equal((await readNetwork({fetcher:async()=>{throw Error('offline')}})).ok,false);
  assert.equal(parseMonetary(demoRead('/v1/monetary')).policy,'legacy_fees_only');
});
