import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWallet, parseWalletData } from '../src/lib/wallet-node.ts';
import { readLiveWallet, toWalletSnapshot } from '../src/lib/wallet-live.ts';

const address = 'a'.repeat(64), other = 'b'.repeat(64), tip = 'c'.repeat(64);
const snap = { tip, tip_height: '120' };
const tx = { id: 'd'.repeat(64), chain_id: '7', sender: address, recipient: other, amount: '9007199254740993', fee: '1', nonce: '0', signature: 'e'.repeat(128) };
function fixture() {
  return {
    status: { chain_id: '7', genesis: 'f'.repeat(64), height: '120', tip, chainwork: '123', state_root: tip, difficulty_bits: 8, pending: 1, peers: 0 },
    monetary: { ...snap, policy: 'rubik_coin_v1', asset: 'RubikCoin', decimals: 8, maturity: '100' },
    account: { ...snap, address, exists: true, balance: '9007199254740993', locked_rewards: '123456789', nonce: '1' },
    history: { ...snap, address, snapshot: tip, snapshot_height: '120', items: [{ status: 'confirmed', transaction: tx, block: tip, height: '110', confirmations: '11', index: '0' }], next_cursor: `${tip}:110:0` },
    pool: { ...snap, items: [{ ...tx, id: '1'.repeat(64), nonce: '1', recipient: address }], total: 21, bytes: '300', truncated: true },
  };
}
function mock(data, paths = []) {
  return async url => {
    paths.push(String(url));
    const p = new URL(url).pathname;
    const key = p === '/v1/status' ? 'status' : p === '/v1/monetary' ? 'monetary' : p === '/v1/mempool' ? 'pool' : p.endsWith('/transactions') ? 'history' : 'account';
    return Response.json(data[key]);
  };
}
test('live wallet preserves atoms, self transfers, confirmed balance and bounded pending semantics', async () => {
  const paths = [], raw = fixture();
  const data = await readWallet(address.toUpperCase(), null, { fetcher: mock(raw, paths) });
  const result = toWalletSnapshot(data);
  assert.equal(result.available, 9007199254740993n);
  assert.equal(result.lockedRewards, 123456789n);
  assert.equal(result.transfers[0].direction, 'self');
  assert.equal(result.transfers[1].confirmations, '11');
  assert.equal(result.transfers[1].timestamp, null);
  assert.equal(result.pendingTruncated, true);
  assert.equal(result.nextCursor, `${tip}:110:0`);
  assert.equal(paths.length, 5);
  await readWallet(address, result.nextCursor, { fetcher: mock(raw, paths) });
  assert.ok(paths.some(p => p.includes('cursor=')));
});
test('rejects malformed amounts, missing reward field, foreign identities and false confirmations', () => {
  for (const mutate of [
    d => { d.account.balance = 12; }, d => { delete d.account.locked_rewards; },
    d => { d.account.locked_rewards = '18446744073709551616'; },
    d => { d.history.address = other; }, d => { d.pool.items[0].chain_id = '8'; },
    d => { d.history.items[0].confirmations = '12'; }, d => { d.monetary.decimals = 18; },
  ]) { const d = fixture(); mutate(d); assert.throws(() => parseWalletData(d)); }
});
test('no demo fallback on unsupported genesis, reorg, offline or inconsistent snapshots', async () => {
  const d = fixture(); d.monetary = { policy: 'legacy_fees_only' };
  await assert.rejects(readWallet(address, null, { fetcher: mock(d) }), /legacy_fees_only/);
  await assert.rejects(readWallet(address, null, { fetcher: async () => new Response('', {status:409}) }), /реорганизации/);
  await assert.rejects(readWallet(address, null, { fetcher: async () => { throw Error('offline'); } }), /узел/);
  const mismatch = fixture(); mismatch.account.tip = other;
  const paths = [];
  await assert.rejects(readWallet(address, null, { fetcher: mock(mismatch, paths) }), /Вершина/);
  assert.equal(paths.length, 10);
  await assert.rejects(readWallet(address, 'invalid', { fetcher: mock(fixture()) }), /страница/);
});
test('client checks requested address and cancellation; unknown account remains explicitly empty', async () => {
  const d = fixture(); d.account.balance = '0'; d.account.exists = false; d.account.nonce = '0'; d.history.items = []; d.history.next_cursor = null;
  const signal = new AbortController().signal;
  const result = await readLiveWallet(address, signal, null, async () => Response.json(d));
  assert.equal(result.exists, false);
  assert.equal(result.available, 0n);
  await assert.rejects(readLiveWallet(other, signal, null, async () => Response.json(fixture())), /другого адреса/);
  const c = new AbortController(); c.abort();
  await assert.rejects(readLiveWallet(address, c.signal, null, async (_, init) => { init.signal.throwIfAborted(); }), {name:'AbortError'});
});
