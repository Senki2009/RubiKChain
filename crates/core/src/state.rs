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
        let mut bytes = b"rubik/state/v1".to_vec();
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
        self.execute_with_fee(tx, chain_id, Some(proposer))
    }
    pub(crate) fn execute_with_fee(
        &mut self,
        tx: &Transaction,
        chain_id: u64,
        proposer: Option<Address>,
    ) -> Result<()> {
        tx.verify(chain_id)?;
        let mut next = self.clone();
        let sender = next.0.get_mut(&tx.sender).ok_or(Error::Balance)?;
        if sender.nonce != tx.nonce {
            return Err(Error::Nonce);
        }
        let cost = tx.amount.checked_add(tx.fee).ok_or(Error::Overflow)?;
        sender.balance = sender.balance.checked_sub(cost).ok_or(Error::Balance)?;
        sender.nonce = sender.nonce.checked_add(1).ok_or(Error::Overflow)?;
        for (address, amount) in
            std::iter::once((tx.recipient, tx.amount)).chain(proposer.map(|p| (p, tx.fee)))
        {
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timing: Option<crate::timing::TimingConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monetary_policy: Option<crate::monetary::MonetaryPolicy>,
    pub chain_id: u64,
    pub difficulty_bits: u8,
    pub allocations: Vec<(Address, u64)>,
}

impl Genesis {
    pub fn ledger(&self) -> Result<Ledger> {
        if self.monetary_policy.is_some() && !self.allocations.is_empty() {
            return Err(Error::Genesis);
        }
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
        let rewards = self
            .monetary_policy
            .map(|_| crate::monetary::Rewards::default());
        let root = rewards
            .as_ref()
            .map_or_else(|| state.root(), |r| r.root(&state));
        let domain: &[u8] = if rewards.is_some() {
            b"rubik/genesis/rubikcoin/v1"
        } else {
            b"rubik/genesis/v1"
        };
        let mut tip = hash(&[
            domain,
            &self.chain_id.to_le_bytes(),
            &[self.difficulty_bits],
            &root,
        ]);
        let timing = self
            .timing
            .as_ref()
            .map(|t| crate::timing::Timing::new(t, self.difficulty_bits))
            .transpose()?;
        if let Some(timing) = &timing {
            tip = hash(&[
                b"rubik/genesis/timing/v1",
                &tip,
                &timing.last_time.to_le_bytes(),
            ]);
        }
        Ok(Ledger {
            chain_id: self.chain_id,
            difficulty_bits: self.difficulty_bits,
            chainwork: 0,
            height: 0,
            tip,
            state,
            rewards,
            timing,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ledger {
    pub timing: Option<crate::timing::Timing>,
    pub chain_id: u64,
    pub difficulty_bits: u8,
    pub chainwork: u128,
    pub height: u64,
    pub tip: Hash,
    pub state: State,
    pub rewards: Option<crate::monetary::Rewards>,
}

impl Ledger {
    pub fn block_work(&self) -> Result<u128> {
        self.timing
            .as_ref()
            .map_or_else(|| crate::pow::work(self.difficulty_bits), |t| Ok(t.work()))
    }
    pub fn target(&self) -> Result<Hash> {
        self.timing.as_ref().map_or_else(
            || crate::pow::target(self.difficulty_bits),
            |t| Ok(t.target()),
        )
    }
    pub fn state_root(&self) -> Hash {
        self.rewards
            .as_ref()
            .map_or_else(|| self.state.root(), |r| r.root(&self.state))
    }
    /// Shared candidate/validation transition; caller works on a cloned ledger.
    pub(crate) fn execute_block(
        &mut self,
        height: u64,
        miner: Address,
        transactions: &[Transaction],
    ) -> Result<()> {
        if let Some(rewards) = &mut self.rewards {
            rewards.mature(&mut self.state, height)?;
            let mut fees = 0u64;
            for tx in transactions {
                self.state.execute_with_fee(tx, self.chain_id, None)?;
                fees = fees.checked_add(tx.fee).ok_or(Error::Overflow)?;
            }
            rewards.issue(height, miner, fees)?;
        } else {
            for tx in transactions {
                self.state.execute(tx, self.chain_id, miner)?;
            }
        }
        Ok(())
    }
    pub fn apply(&mut self, block: &Block) -> Result<()> {
        block.verify(self)?;
        let mut next = self.clone();
        next.execute_block(block.header.height, block.header.miner, &block.transactions)?;
        if next.state_root() != block.header.state_root {
            return Err(Error::Commitment);
        }
        let chainwork = self
            .chainwork
            .checked_add(self.block_work()?)
            .ok_or(Error::Overflow)?;
        if let Some(timing) = &mut next.timing {
            timing.advance(
                block.header.height,
                block.header.timestamp.ok_or(Error::Timestamp)?,
            )?;
        }
        self.state = next.state;
        self.rewards = next.rewards;
        self.timing = next.timing;
        self.chainwork = chainwork;
        self.height = block.header.height;
        self.tip = block.id();
        Ok(())
    }
}
