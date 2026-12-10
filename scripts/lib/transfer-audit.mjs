// Independent bounded RubikCoin fixture model; never use its public test keys for funds.
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

const hash = (...parts) => createHash('sha256').update(Buffer.concat(parts.map(p =>
  typeof p === 'string' ? Buffer.from(p) : p))).digest();
const hex = value => { assert.match(value,/^[0-9a-f]{64}$/); return Buffer.from(value,'hex'); };
const amount = value => {
  assert.match(value,/^(0|[1-9][0-9]*)$/);
  const n = BigInt(value); assert.ok(n <= (1n << 64n)-1n); return n;
};
const u64 = value => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64LE(BigInt(value)); return bytes; };
export function testKey(byte) {
  const key = createPrivateKey({format:'der',type:'pkcs8',key:Buffer.concat([
    Buffer.from('302e020100300506032b657004220420','hex'), Buffer.alloc(32,byte),
  ])});
  return {key, address:createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32).toString('hex')};
}
function signingBytes(tx) {
  return Buffer.concat([Buffer.from('rubik/tx/v1'),u64(amount(tx.chain_id)),hex(tx.sender),hex(tx.recipient),
    u64(amount(tx.amount)),u64(amount(tx.fee)),u64(amount(tx.nonce))]);
}
export function transactionId(tx) {
  assert.match(tx.signature,/^[0-9a-f]{128}$/);
  return hash('rubik/txid/v1',signingBytes(tx),Buffer.from(tx.signature,'hex')).toString('hex');
}
export function signTransfer(key, chainId, recipient, value, fee, nonce) {
  const tx = {chain_id:chainId,sender:key.address,recipient,amount:String(value),fee:String(fee),nonce:String(nonce)};
  return {...tx,signature:sign(null,signingBytes(tx),key.key).toString('hex')};
}
export function transactionRoot(ids) {
  if (!ids.length) return hash('rubik/empty/v1').toString('hex');
  let level = ids.map(id => hash('rubik/leaf/v1',hex(id)));
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(hash('rubik/branch/v1',level[i],level[i+1] ?? level[i]));
    level = next;
  }
  return level[0].toString('hex');
}

export class TransferAudit {
  constructor(chainId, miners, allowed) {
    this.chainId = chainId; this.miners = new Set(miners); this.allowed = allowed;
    this.accounts = new Map(); this.pending = new Map(); this.height = 0n; this.minted = 0n;
    this.fees = 0n; this.maturedFees = 0n; this.transactions = []; this.blocks = new Map();
  }
  account(address) {
    if (!this.accounts.has(address)) this.accounts.set(address,{balance:0n,nonce:0n});
    return this.accounts.get(address);
  }
  root() {
    const state = hash('rubik/state/v1',u64(this.accounts.size),...Array.from(this.accounts).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
      .flatMap(([address,account]) => [hex(address),u64(account.balance),u64(account.nonce)]));
    return hash('rubik/monetary-state/v1',state,u64(this.minted),u64(this.pending.size),
      ...Array.from(this.pending).sort(([a],[b]) => a < b ? -1 : 1)
        .flatMap(([height,reward]) => [u64(height),hex(reward.miner),u64(reward.amount)])).toString('hex');
  }
  genesis(spec) {
    const base = hash('rubik/genesis/rubikcoin/v1',u64(spec.chain_id),Buffer.from([spec.difficulty_bits]),hex(this.root()));
    return hash('rubik/genesis/timing/v1',base,u64(spec.timing.genesis_time)).toString('hex');
  }
  apply(block) {
    const height = amount(block.height);
    assert.equal(height,this.height+1n); assert.ok(height < 2100000n);
    assert.ok(this.miners.has(block.miner),'Unexpected miner');
    assert.equal(block.transaction_count,String(block.transactions.length));
    assert.equal(block.transaction_root,transactionRoot(block.transactions.map(tx => tx.id)));
    const mature = this.pending.get(height);
    if (mature) {
      this.account(mature.miner).balance += mature.amount; this.maturedFees += mature.fees;
      this.pending.delete(height);
    }
    let fees = 0n;
    for (const tx of block.transactions) {
      assert.equal(tx.chain_id,this.chainId);
      assert.equal(tx.id,transactionId(tx));
      assert.ok(this.allowed.has(tx.id),'Unscheduled transaction');
      const publicKey = createPublicKey({format:'der',type:'spki',key:Buffer.concat([
        Buffer.from('302a300506032b6570032100','hex'),hex(tx.sender),
      ])});
      assert.ok(verify(null,signingBytes(tx),publicKey,Buffer.from(tx.signature,'hex')),'Invalid signature');
      const value = amount(tx.amount), fee = amount(tx.fee), nonce = amount(tx.nonce);
      assert.ok(value > 0n && fee > 0n);
      const sender = this.account(tx.sender);
      assert.equal(sender.nonce,nonce); assert.ok(sender.balance >= value+fee,'Insufficient mature funds');
      sender.balance -= value+fee; sender.nonce++;
      this.account(tx.recipient).balance += value; fees += fee;
      this.transactions.push({id:tx.id,height:block.height,miner:block.miner,fee:tx.fee});
    }
    this.pending.set(height+100n,{miner:block.miner,amount:1000000000n+fees,fees});
    this.minted += 1000000000n; this.fees += fees; this.height = height;
    this.blocks.set(block.miner,(this.blocks.get(block.miner) ?? 0)+1);
    const summary = this.summary();
    assert.equal(BigInt(summary.balance)+BigInt(summary.locked),this.minted,'Supply conservation');
    return this.root();
  }
  summary() {
    const addresses = new Set([...this.accounts.keys(),...this.miners]);
    const accounts = [...addresses].sort().map(address => {
      const account = this.accounts.get(address) ?? {balance:0n,nonce:0n};
      const locked = [...this.pending.values()].filter(r => r.miner === address).reduce((n,r) => n+r.amount,0n);
      return {address,balance:String(account.balance),nonce:String(account.nonce),locked_rewards:String(locked)};
    });
    return {minted:String(this.minted),balance:String(accounts.reduce((n,a) => n+BigInt(a.balance),0n)),
      locked:String([...this.pending.values()].reduce((n,r) => n+r.amount,0n)),
      fees:String(this.fees),matured_fees:String(this.maturedFees),accounts,
      miner_blocks:Object.fromEntries(this.blocks),transactions:this.transactions};
  }
}
