//! Deterministic, synchronous ledger rules. No clock, I/O or networking.
pub mod block;
pub mod chain;
pub mod crypto;
pub mod mempool;
pub mod monetary;
pub mod pow;
pub mod state;
pub mod timing;
pub mod transaction;
pub mod wire;

pub use block::{Block, Header};
pub use crypto::{Address, Hash};
pub use state::{Account, Genesis, Ledger, State};
pub use transaction::Transaction;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum Error {
    #[error("invalid or future block timestamp")]
    Timestamp,
    #[error("invalid signature or public key")]
    Signature,
    #[error("wrong chain id")]
    Chain,
    #[error("invalid nonce")]
    Nonce,
    #[error("amount and fee must be positive")]
    Amount,
    #[error("insufficient balance")]
    Balance,
    #[error("integer overflow")]
    Overflow,
    #[error("invalid genesis allocation")]
    Genesis,
    #[error("block does not extend the tip")]
    Parent,
    #[error("invalid proof of work")]
    ProofOfWork,
    #[error("invalid or unexpected difficulty")]
    Difficulty,
    #[error("mining budget exhausted")]
    MiningExhausted,
    #[error("duplicate block")]
    Duplicate,
    #[error("block commitment mismatch")]
    Commitment,
    #[error("size limit exceeded")]
    Limit,
}

pub type Result<T> = std::result::Result<T, Error>;
