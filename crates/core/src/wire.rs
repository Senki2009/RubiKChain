//! Bounded JSON entry points for untrusted payloads. Consensus uses binary bytes.
use crate::{Block, Transaction};

#[derive(Debug, thiserror::Error)]
pub enum ParseError {
    #[error("message exceeds protocol size limit")]
    Limit,
    #[error("malformed JSON: {0}")]
    Json(#[from] serde_json::Error),
}

pub fn transaction(bytes: &[u8]) -> Result<Transaction, ParseError> {
    if bytes.len() > 4096 {
        return Err(ParseError::Limit);
    }
    let tx: Transaction = serde_json::from_slice(bytes)?;
    if tx.signature.len() != 64 {
        return Err(ParseError::Limit);
    }
    Ok(tx)
}

pub fn block(bytes: &[u8]) -> Result<Block, ParseError> {
    if bytes.len() > 1024 * 1024 {
        return Err(ParseError::Limit);
    }
    let block: Block = serde_json::from_slice(bytes)?;
    if block.transactions.len() > crate::block::MAX_TRANSACTIONS
        || block.signature.len() != 64
        || block.transactions.iter().any(|tx| tx.signature.len() != 64)
    {
        return Err(ParseError::Limit);
    }
    Ok(block)
}
