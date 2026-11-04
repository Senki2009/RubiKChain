use crate::{
    crypto::{hash, merkle_root},
    Address, Error, Hash, Ledger, Result, Transaction,
};
use serde::{Deserialize, Serialize};

pub const MAX_TRANSACTIONS: usize = 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Header {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<u64>,
    pub chain_id: u64,
    pub height: u64,
    pub parent: Hash,
    pub miner: Address,
    pub transaction_count: u64,
    pub transaction_root: Hash,
    pub state_root: Hash,
    pub target: Hash,
    pub nonce: u64,
}

impl Header {
    pub fn bytes(&self) -> Vec<u8> {
        let mut bytes = if self.timestamp.is_some() {
            b"rubik/block/timed/v1".to_vec()
        } else {
            b"rubik/block/v1".to_vec()
        };
        bytes.extend(self.chain_id.to_le_bytes());
        bytes.extend(self.height.to_le_bytes());
        bytes.extend(self.parent);
        bytes.extend(self.miner);
        bytes.extend(self.transaction_count.to_le_bytes());
        bytes.extend(self.transaction_root);
        bytes.extend(self.state_root);
        bytes.extend(self.target);
        bytes.extend(self.nonce.to_le_bytes());
        if let Some(timestamp) = self.timestamp {
            bytes.extend(timestamp.to_le_bytes());
        }
        bytes
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Block {
    pub header: Header,
    pub transactions: Vec<Transaction>,
}

impl Block {
    /// Construct a candidate; mine it before acceptance.
    pub fn candidate(
        ledger: &Ledger,
        miner: Address,
        transactions: Vec<Transaction>,
    ) -> Result<Self> {
        Self::candidate_at(ledger, miner, transactions, None)
    }
    pub fn candidate_at(
        ledger: &Ledger,
        miner: Address,
        transactions: Vec<Transaction>,
        timestamp: Option<u64>,
    ) -> Result<Self> {
        match (&ledger.timing, timestamp) {
            (Some(timing), Some(time)) if time > timing.last_time => (),
            (None, None) => (),
            _ => return Err(Error::Timestamp),
        }
        if transactions.len() > MAX_TRANSACTIONS {
            return Err(Error::Limit);
        }
        let mut next = ledger.clone();
        let height = ledger.height.checked_add(1).ok_or(Error::Overflow)?;
        next.execute_block(height, miner, &transactions)?;
        Ok(Self {
            header: Header {
                timestamp,
                chain_id: ledger.chain_id,
                height: ledger.height.checked_add(1).ok_or(Error::Overflow)?,
                parent: ledger.tip,
                miner,
                transaction_count: transactions.len() as u64,
                transaction_root: merkle_root(
                    &transactions.iter().map(Transaction::id).collect::<Vec<_>>(),
                ),
                state_root: next.state_root(),
                target: ledger.target()?,
                nonce: 0,
            },
            transactions,
        })
    }

    /// Bounded search; resumes at the next nonce on budget exhaustion, never wraps.
    pub fn mine(&mut self, attempts: u64) -> Result<()> {
        for _ in 0..attempts {
            if self.id() <= self.header.target {
                return Ok(());
            }
            self.header.nonce = self
                .header
                .nonce
                .checked_add(1)
                .ok_or(Error::MiningExhausted)?;
        }
        Err(Error::MiningExhausted)
    }
    pub fn id(&self) -> Hash {
        hash(&[&self.header.bytes()])
    }

    pub fn verify(&self, ledger: &Ledger) -> Result<()> {
        if self.transactions.len() > MAX_TRANSACTIONS {
            return Err(Error::Limit);
        }
        if self.header.chain_id != ledger.chain_id {
            return Err(Error::Chain);
        }
        if self.header.parent != ledger.tip
            || self.header.height != ledger.height.checked_add(1).ok_or(Error::Overflow)?
        {
            return Err(Error::Parent);
        }
        match (&ledger.timing, self.header.timestamp) {
            (Some(timing), Some(time)) if time > timing.last_time => (),
            (None, None) => (),
            _ => return Err(Error::Timestamp),
        }
        if self.header.target != ledger.target()? {
            return Err(Error::Difficulty);
        }
        if self.id() > self.header.target {
            return Err(Error::ProofOfWork);
        }
        let root = merkle_root(
            &self
                .transactions
                .iter()
                .map(Transaction::id)
                .collect::<Vec<_>>(),
        );
        if self.header.transaction_count != self.transactions.len() as u64
            || self.header.transaction_root != root
        {
            return Err(Error::Commitment);
        }
        Ok(())
    }
}
