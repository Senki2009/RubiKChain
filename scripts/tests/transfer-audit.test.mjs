import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { TransferAudit, testKey, signTransfer, transactionId, transactionRoot } from '../lib/transfer-audit.mjs';
import { auditChain, targetHex, timedBlockId } from '../lib/timed-audit.mjs';

const sender = testKey(81), miner = testKey(82), recipient = testKey(83);
const block = (height, address, transactions = []) => ({height:String(height),miner:address,
  transaction_count:String(transactions.length),transactions,transaction_root:transactionRoot(transactions.map(tx => tx.id))});
const signed = (key, to, value, fee, nonce) => {
  const tx = signTransfer(key,'96',to,value,fee,nonce); return {...tx,id:transactionId(tx)};
};
function funded(allowed) {
  const ledger = new TransferAudit('96',[sender.address,miner.address],allowed);
  for (let height = 1; height <= 100; height++) ledger.apply(block(height,sender.address));
  return ledger;
}
test('transactions spend matured rewards; fees mature with the actual block miner', () => {
  const payment = signed(sender,recipient.address,100n,7n,0n);
  const self = signed(recipient,recipient.address,10n,1n,0n);
  const ledger = funded(new Set([payment.id,self.id]));
  assert.equal(ledger.summary().balance,'0');
  ledger.apply(block(101,miner.address,[payment]));
  const first = ledger.summary();
  assert.equal(first.accounts.find(a => a.address === sender.address).balance,'999999893');
  assert.equal(first.accounts.find(a => a.address === recipient.address).balance,'100');
  assert.equal(first.locked,'100000000007');
  ledger.apply(block(102,sender.address,[self]));
  assert.equal(ledger.summary().accounts.find(a => a.address === recipient.address).balance,'99');
  for (let height = 103; height <= 200; height++) ledger.apply(block(height,sender.address));
  assert.equal(ledger.summary().matured_fees,'0');
  ledger.apply(block(201,sender.address));
  assert.equal(ledger.summary().matured_fees,'7');
  assert.equal(ledger.summary().accounts.find(a => a.address === miner.address).balance,'1000000007');
  ledger.apply(block(202,sender.address));
  const final = ledger.summary();
  assert.equal(final.matured_fees,'8'); assert.equal(final.fees,'8');
  assert.equal(BigInt(final.balance)+BigInt(final.locked),202000000000n);
});
test('invalid signatures, nonces, overspends and unscheduled transfers fail the model', () => {
  const good = signed(sender,recipient.address,100n,7n,0n);
  const badSignature = {...good,signature:'00'.repeat(64)}; badSignature.id = transactionId(badSignature);
  for (const tx of [badSignature, signed(sender,recipient.address,100n,7n,1n),
    signed(sender,recipient.address,1000000000n,1n,0n)]) {
    const ledger = funded(new Set([tx.id]));
    assert.throws(() => ledger.apply(block(101,miner.address,[tx])));
  }
  assert.throws(() => funded(new Set()).apply(block(101,miner.address,[good])));
  const ledger = funded(new Set([good.id]));
  ledger.apply(block(101,miner.address,[good]));
  assert.throws(() => ledger.apply(block(102,miner.address,[good])));
});
test('Merkle commitment preserves order and duplicates the odd final leaf', () => {
  const hash = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
  const ids = [1,2,3].map(n => Buffer.alloc(32,n));
  const leaves = ids.map(id => hash(Buffer.from('rubik/leaf/v1'),id));
  const branch = (a,b) => hash(Buffer.from('rubik/branch/v1'),a,b);
  const expected = branch(branch(leaves[0],leaves[1]),branch(leaves[2],leaves[2])).toString('hex');
  assert.equal(transactionRoot(ids.map(id => id.toString('hex'))),expected);
  assert.notEqual(transactionRoot(ids.reverse().map(id => id.toString('hex'))),expected);
});

test('full chain audit rejects a mined header committing to the wrong ledger state', async () => {
  const spec = {chain_id:'96',difficulty_bits:1,timing:{genesis_time:1000}};
  const fresh = () => new TransferAudit('96',[sender.address,miner.address],new Set());
  const genesis = fresh().genesis(spec);
  const first = {...block(1,sender.address),chain_id:'96',parent:genesis,
    timestamp:'1001',target:targetHex(1n << 63n),nonce:'0'};
  first.state_root = fresh().apply(first);
  async function audit(candidate) {
    do {
      candidate.nonce = String(BigInt(candidate.nonce)+1n);
      candidate.id = timedBlockId(candidate);
    } while (candidate.id > candidate.target);
    const status = {difficulty_policy:'epoch_60_v1',genesis,height:'1',tip:candidate.id,
      chainwork:'2',next_target:candidate.target,next_work:'2',last_timestamp:'1001',state_root:candidate.state_root};
    return auditChain(async () => candidate,status,spec,genesis,fresh());
  }
  assert.equal((await audit({...first})).rewards.minted,'1000000000');
  await assert.rejects(audit({...first,state_root:'ee'.repeat(32)}),/State commitment at 1/);
});
