use crate::{crypto::hash, Address, Block, Error, Hash, Result, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Account {
    pub balance: u64,
    pub nonce: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct State(pub BTreeMap<Address, Account>);

impl State {
    pub fn root(&self) -> Hash {
        let mut bytes = b"cubik/state/v1".to_vec();
        bytes.extend((self.0.len() as u64).to_le_bytes());
        for (address, account) in &self.0 {
            bytes.extend(address);
            bytes.extend(account.balance.to_le_bytes());
            bytes.extend(account.nonce.to_le_bytes());
        }
        hash(&[&bytes])
    }

    /// Failure is atomic even when sender, receiver and fee recipient alias.
    pub fn execute(&mut self, tx: &Transaction, chain_id: u64, proposer: Address) -> Result<()> {
        tx.verify(chain_id)?;
        let mut next = self.clone();
        let sender = next.0.get_mut(&tx.sender).ok_or(Error::Balance)?;
        if sender.nonce != tx.nonce {
            return Err(Error::Nonce);
        }
        let cost = tx.amount.checked_add(tx.fee).ok_or(Error::Overflow)?;
        sender.balance = sender.balance.checked_sub(cost).ok_or(Error::Balance)?;
        sender.nonce = sender.nonce.checked_add(1).ok_or(Error::Overflow)?;
        for (address, amount) in [(tx.recipient, tx.amount), (proposer, tx.fee)] {
            let account = next.0.entry(address).or_default();
            account.balance = account.balance.checked_add(amount).ok_or(Error::Overflow)?;
        }
        *self = next;
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Genesis {
    pub chain_id: u64,
    pub difficulty_bits: u8,
    pub allocations: Vec<(Address, u64)>,
}

impl Genesis {
    pub fn ledger(&self) -> Result<Ledger> {
        let mut state = State::default();
        let mut supply = 0u64;
        crate::pow::target(self.difficulty_bits)?;
        for (address, balance) in &self.allocations {
            supply = supply.checked_add(*balance).ok_or(Error::Overflow)?;
            if state
                .0
                .insert(
                    *address,
                    Account {
                        balance: *balance,
                        nonce: 0,
                    },
                )
                .is_some()
            {
                return Err(Error::Genesis);
            }
        }
        let tip = hash(&[
            b"cubik/genesis/v1",
            &self.chain_id.to_le_bytes(),
            &[self.difficulty_bits],
            &state.root(),
        ]);
        Ok(Ledger {
            chain_id: self.chain_id,
            difficulty_bits: self.difficulty_bits,
            chainwork: 0,
            height: 0,
            tip,
            state,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ledger {
    pub chain_id: u64,
    pub difficulty_bits: u8,
    pub chainwork: u128,
    pub height: u64,
    pub tip: Hash,
    pub state: State,
}

impl Ledger {
    pub fn apply(&mut self, block: &Block) -> Result<()> {
        block.verify(self)?;
        let mut state = self.state.clone();
        for tx in &block.transactions {
            state.execute(tx, self.chain_id, block.header.miner)?;
        }
        if state.root() != block.header.state_root {
            return Err(Error::Commitment);
        }
        let chainwork = self
            .chainwork
            .checked_add(crate::pow::work(self.difficulty_bits)?)
            .ok_or(Error::Overflow)?;
        self.state = state;
        self.chainwork = chainwork;
        self.height = block.header.height;
        self.tip = block.id();
        Ok(())
    }
}
