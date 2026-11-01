import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatUnits, parseSearch, shorten } from '../src/lib/format.ts';
import { demoRead, demoAddress } from '../src/lib/demo.ts';
import { parseHistory, parseFeed, parsePool, isHistoryCursor } from '../src/lib/node-api.ts';
import { parseStatus, parsePage, parseBlock, parseAccount, parseTransaction, request } from '../src/lib/node-api.ts';
const hash = 'a'.repeat(64);
test('mempool validates bounds and pending demo lookup without claiming confirmation', () => {
  const raw = demoRead('/v1/mempool'), pool = parsePool(raw);
  assert.equal(pool.total, 1);
  assert.equal(pool.truncated, false);
  assert.equal(parseTransaction(demoRead(`/v1/transactions/${pool.items[0].id}`)).status, 'pending');
  assert.equal(parseFeed(demoRead('/v1/transactions')).items.some(item => item.transaction.id === pool.items[0].id), false);
  assert.throws(() => parsePool({...raw,total:0}));
  assert.throws(() => parsePool({...raw,total:4097}));
  assert.throws(() => parsePool({...raw,truncated:true}));
  assert.throws(() => parsePool({...raw,items:[raw.items[0],raw.items[0]],total:2}));
  assert.equal(parsePool({...raw,items:[],total:0,bytes:'0'}).items.length, 0);
});
test('global feed has complete pagination and rejects account-scoped or duplicate results', () => {
  const first = parseFeed(demoRead('/v1/transactions'));
  const second = parseFeed(demoRead(`/v1/transactions?cursor=${first.next_cursor}`));
  assert.equal(first.address, null);
  assert.equal(new Set([...first.items, ...second.items].map(item => item.transaction.id)).size, 18);
  assert.equal(second.next_cursor, null);
  assert.throws(() => parseFeed(demoRead(`/v1/accounts/${demoAddress}/transactions`)));
  assert.throws(() => parseHistory(demoRead('/v1/transactions')));
  const raw = demoRead('/v1/transactions');
  assert.throws(() => parseFeed({...raw, items:[raw.items[0],raw.items[0]]}));
});

test('address history validates snapshots, pagination, membership and reorg errors', async () => {
  const path = `/v1/accounts/${demoAddress}/transactions`;
  const raw = demoRead(path), first = parseHistory(raw);
  const second = parseHistory(demoRead(`${path}?cursor=${first.next_cursor}`));
  assert.equal(first.items.length, 10);
  assert.equal(second.items.length, 8);
  assert.equal(second.next_cursor, null);
  assert.equal(new Set([...first.items, ...second.items].map(x => x.transaction.id)).size, 18);
  assert.throws(() => parseHistory({...raw, address: hash}));
  assert.throws(() => parseHistory({...raw, items: [...raw.items].reverse()}));
  assert.throws(() => parseHistory({...raw, snapshot_height:'1'}));
  assert.throws(() => parseHistory({...raw, next_cursor:`${hash}:23:0`}));
  assert.equal(isHistoryCursor(`${hash}:23:1024`), false);
  const result = await request(path, parseHistory, {fetcher:async()=>new Response('{}',{status:409})});
  assert.equal(result.kind, 'reorg');
});
test('exact integer formatting, including zero and the u64 maximum', () => {
  assert.equal(formatUnits('18446744073709551615'), '18,446,744,073,709,551,615');
  assert.equal(formatUnits('0'), '0');
  assert.equal(shorten(hash), `${'a'.repeat(10)}…${'a'.repeat(8)}`);
});
test('search distinguishes explicit types and preserves ambiguity', () => {
  assert.deepEqual(parseSearch(' 42 '), {kind:'block',value:'42'});
  assert.deepEqual(parseSearch(hash.toUpperCase()), {kind:'hash',value:hash});
  assert.deepEqual(parseSearch(`tx:${hash}`), {kind:'tx',value:hash});
  assert.deepEqual(parseSearch(`address:${hash}`), {kind:'address',value:hash});
  for (const input of ['', '-1', '01', '18446744073709551616', 'tx:42', '../secret', 'g'.repeat(64)]) assert.equal(parseSearch(input), null);
});
test('demo fixtures satisfy real response contracts and paginate without overlap', () => {
  assert.equal(parseStatus(demoRead('/v1/status')).height, '24');
  const first = parsePage(demoRead('/v1/blocks'));
  const next = parsePage(demoRead(`/v1/blocks?before=${first.next_before}`));
  assert.equal(first.items.length,10);
  assert.equal(next.items[0].height,'14');
  assert.equal(first.items.some(a=>next.items.some(b=>a.id===b.id)),false);
  const empty = parseBlock(demoRead('/v1/blocks/24'));
  assert.deepEqual(empty.transactions,[]);
  const block = parseBlock(demoRead('/v1/blocks/23'));
  const tx = parseTransaction(demoRead(`/v1/transactions/${block.transactions[0].id}`));
  assert.equal(tx.status,'confirmed');
  assert.equal(parseAccount(demoRead(`/v1/accounts/${tx.transaction.sender}`)).balance,'18446744073709551615');
  assert.equal(demoRead(`/v1/transactions/${hash}`),null);
});
test('malformed blocks, signatures and transaction semantics are rejected', () => {
  const block=demoRead('/v1/blocks/23');
  assert.throws(()=>parseBlock({...block,transaction_count:'0'}));
  assert.throws(()=>parseBlock({...block,transactions:[{...block.transactions[0],signature:'bad'}]}));
  assert.throws(()=>parseAccount({tip:hash,tip_height:'1',address:hash,exists:true,balance:4,nonce:'0'}));
  assert.throws(()=>parseTransaction({tip:hash,tip_height:'1',transaction:block.transactions[0],status:'rejected'}));
  assert.equal(parseTransaction({tip:hash,tip_height:'1',transaction:block.transactions[0],status:'pending'}).status,'pending');
});
test('caller cancellation propagates to the node request', async () => {
  const controller = new AbortController(); controller.abort();
  const result=await request('/v1/status',parseStatus,{signal:controller.signal,fetcher:async(_url,opts)=>{assert.equal(opts.signal.aborted,true);throw new Error('aborted');}});
  assert.equal(result.ok,false);
});
