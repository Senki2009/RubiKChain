use crate::crypto::{hash, verify, Address, Hash};
use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Transaction {
    pub chain_id: u64,
    pub sender: Address,
    pub recipient: Address,
    pub amount: u64,
    pub fee: u64,
    pub nonce: u64,
    pub signature: Vec<u8>,
}

impl Transaction {
    pub fn sign(
        key: &SigningKey,
        chain_id: u64,
        recipient: Address,
        amount: u64,
        fee: u64,
        nonce: u64,
    ) -> Self {
        let mut tx = Self {
            chain_id,
            sender: key.verifying_key().to_bytes(),
            recipient,
            amount,
            fee,
            nonce,
            signature: vec![],
        };
        tx.signature = key.sign(&tx.signing_bytes()).to_bytes().to_vec();
        tx
    }

    pub fn signing_bytes(&self) -> Vec<u8> {
        let mut bytes = b"aether/tx/v0".to_vec();
        bytes.extend(self.chain_id.to_le_bytes());
        bytes.extend(self.sender);
        bytes.extend(self.recipient);
        bytes.extend(self.amount.to_le_bytes());
        bytes.extend(self.fee.to_le_bytes());
        bytes.extend(self.nonce.to_le_bytes());
        bytes
    }

    pub fn id(&self) -> Hash {
        hash(&[b"aether/txid/v0", &self.signing_bytes(), &self.signature])
    }

    pub fn verify(&self, chain_id: u64) -> crate::Result<()> {
        if self.chain_id != chain_id {
            return Err(crate::Error::Chain);
        }
        if self.amount == 0 || self.fee == 0 {
            return Err(crate::Error::Amount);
        }
        verify(&self.sender, &self.signing_bytes(), &self.signature)
    }
}
