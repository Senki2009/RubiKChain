use crate::{
    crypto::{hash, merkle_root, verify},
    Address, Error, Hash, Ledger, Result, Transaction,
};
use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};

pub const MAX_TRANSACTIONS: usize = 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Header {
    pub chain_id: u64,
    pub height: u64,
    pub parent: Hash,
    pub proposer: Address,
    pub transaction_count: u64,
    pub transaction_root: Hash,
    pub state_root: Hash,
}

impl Header {
    pub fn bytes(&self) -> Vec<u8> {
        let mut bytes = b"aether/block/v0".to_vec();
        bytes.extend(self.chain_id.to_le_bytes());
        bytes.extend(self.height.to_le_bytes());
        bytes.extend(self.parent);
        bytes.extend(self.proposer);
        bytes.extend(self.transaction_count.to_le_bytes());
        bytes.extend(self.transaction_root);
        bytes.extend(self.state_root);
        bytes
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Block {
    pub header: Header,
    pub transactions: Vec<Transaction>,
    pub signature: Vec<u8>,
}

impl Block {
    pub fn propose(
        ledger: &Ledger,
        key: &SigningKey,
        transactions: Vec<Transaction>,
    ) -> Result<Self> {
        if transactions.len() > MAX_TRANSACTIONS {
            return Err(Error::Limit);
        }
        let proposer = key.verifying_key().to_bytes();
        if proposer != ledger.authority {
            return Err(Error::Authority);
        }
        let mut state = ledger.state.clone();
        for tx in &transactions {
            state.execute(tx, ledger.chain_id, proposer)?;
        }
        let header = Header {
            chain_id: ledger.chain_id,
            height: ledger.height.checked_add(1).ok_or(Error::Overflow)?,
            parent: ledger.tip,
            proposer,
            transaction_count: transactions.len() as u64,
            transaction_root: merkle_root(
                &transactions.iter().map(Transaction::id).collect::<Vec<_>>(),
            ),
            state_root: state.root(),
        };
        let signature = key.sign(&header.bytes()).to_bytes().to_vec();
        Ok(Self {
            header,
            transactions,
            signature,
        })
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
        if self.header.proposer != ledger.authority {
            return Err(Error::Authority);
        }
        verify(&self.header.proposer, &self.header.bytes(), &self.signature)?;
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
