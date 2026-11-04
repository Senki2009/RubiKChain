//! Bounded, conservative per-sender reservations; no replacement or eviction.
use crate::{Address, Hash, Ledger, Transaction};
use std::collections::BTreeMap;

#[derive(Debug, thiserror::Error)]
pub enum PoolError {
    #[error(transparent)]
    Invalid(#[from] crate::Error),
    #[error("duplicate transaction or conflicting sender nonce")]
    Conflict,
    #[error("nonce must follow the sender's pending sequence")]
    Nonce,
    #[error("pending transfers exceed confirmed balance")]
    Balance,
    #[error("mempool entry or byte limit reached")]
    Full,
    #[error("transaction encoding failed")]
    Encoding,
}

pub struct Mempool {
    entries: BTreeMap<(Address, u64), Transaction>,
    bytes: usize,
    max_entries: usize,
    max_bytes: usize,
}

impl Mempool {
    pub fn new(max_entries: usize, max_bytes: usize) -> Self {
        Self {
            entries: BTreeMap::new(),
            bytes: 0,
            max_entries,
            max_bytes,
        }
    }
    pub fn len(&self) -> usize {
        self.entries.len()
    }
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
    pub fn bytes(&self) -> usize {
        self.bytes
    }
    /// Deterministic sender/nonce pages for bounded peer exchange.
    pub fn page(&self, offset: usize, limit: usize) -> Vec<Transaction> {
        self.entries
            .values()
            .skip(offset)
            .take(limit)
            .cloned()
            .collect()
    }

    pub fn insert(&mut self, tx: Transaction, ledger: &Ledger) -> Result<Hash, PoolError> {
        tx.verify(ledger.chain_id)?;
        let key = (tx.sender, tx.nonce);
        if self.entries.contains_key(&key) {
            return Err(PoolError::Conflict);
        }
        let account = ledger.state.0.get(&tx.sender).ok_or(PoolError::Balance)?;
        let mut nonce = account.nonce;
        let mut reserved = 0u64;
        for pending in self
            .entries
            .range((tx.sender, 0)..=(tx.sender, u64::MAX))
            .map(|(_, tx)| tx)
        {
            nonce = nonce.checked_add(1).ok_or(crate::Error::Overflow)?;
            reserved = reserved
                .checked_add(pending.amount)
                .and_then(|n| n.checked_add(pending.fee))
                .ok_or(crate::Error::Overflow)?;
        }
        if tx.nonce != nonce {
            return Err(PoolError::Nonce);
        }
        nonce.checked_add(1).ok_or(crate::Error::Overflow)?;
        let cost = tx
            .amount
            .checked_add(tx.fee)
            .ok_or(crate::Error::Overflow)?;
        if reserved.checked_add(cost).ok_or(crate::Error::Overflow)? > account.balance {
            return Err(PoolError::Balance);
        }
        let size = serde_json::to_vec(&tx)
            .map_err(|_| PoolError::Encoding)?
            .len();
        if size > 4096
            || self.len() >= self.max_entries
            || size > self.max_bytes.saturating_sub(self.bytes)
        {
            return Err(PoolError::Full);
        }
        let id = tx.id();
        self.bytes += size;
        self.entries.insert(key, tx);
        Ok(id)
    }

    /// Highest absolute fee among executable heads; ID breaks equal-fee ties.
    pub fn select(&self, ledger: &Ledger, miner: Address, limit: usize) -> Vec<Transaction> {
        let mut state = ledger.state.clone();
        let mut selected = Vec::new();
        let mut pending: Vec<_> = self.entries.values().collect();
        pending.sort_by(|a, b| b.fee.cmp(&a.fee).then_with(|| a.id().cmp(&b.id())));
        while selected.len() < limit.min(crate::block::MAX_TRANSACTIONS) {
            let Some(index) = pending.iter().position(|tx| {
                state
                    .0
                    .get(&tx.sender)
                    .is_some_and(|account| account.nonce == tx.nonce)
                    && state
                        .execute_with_fee(
                            tx,
                            ledger.chain_id,
                            if ledger.rewards.is_some() {
                                None
                            } else {
                                Some(miner)
                            },
                        )
                        .is_ok()
            }) else {
                break;
            };
            selected.push(pending.remove(index).clone());
        }
        selected
    }

    /// Remove confirmed/stale entries and reconsider disconnected branch transfers.
    /// Sorting nonce-first preserves dependencies; higher fee wins reorg conflicts.
    pub fn reconcile(&mut self, ledger: &Ledger, disconnected: Vec<Transaction>) {
        let mut candidates: Vec<_> = std::mem::take(&mut self.entries).into_values().collect();
        candidates.extend(disconnected);
        candidates.sort_by(|a, b| {
            a.sender
                .cmp(&b.sender)
                .then(a.nonce.cmp(&b.nonce))
                .then(b.fee.cmp(&a.fee))
                .then_with(|| a.id().cmp(&b.id()))
        });
        self.bytes = 0;
        for tx in candidates {
            let _ = self.insert(tx, ledger);
        }
    }
}
