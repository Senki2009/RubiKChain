//! Validated branch snapshots and maximum-work fork choice.
use crate::{Block, Error, Genesis, Hash, Ledger, Result};
use std::collections::BTreeMap;

pub struct Chain {
    states: BTreeMap<Hash, Ledger>,
    blocks: BTreeMap<Hash, Block>,
    best: Hash,
    canonical: BTreeMap<u64, Hash>,
    transactions: BTreeMap<Hash, Vec<Hash>>,
    addresses: BTreeMap<Hash, BTreeMap<(u64, usize), Hash>>,
    confirmed: BTreeMap<(u64, usize), Hash>,
}

impl Chain {
    pub fn new(genesis: &Genesis) -> Result<Self> {
        let ledger = genesis.ledger()?;
        let best = ledger.tip;
        Ok(Self {
            states: BTreeMap::from([(best, ledger)]),
            blocks: BTreeMap::new(),
            best,
            canonical: BTreeMap::new(),
            transactions: BTreeMap::new(),
            addresses: BTreeMap::new(),
            confirmed: BTreeMap::new(),
        })
    }
    pub fn ledger(&self) -> &Ledger {
        &self.states[&self.best]
    }
    pub fn state_at(&self, id: &Hash) -> Option<&Ledger> {
        self.states.get(id)
    }
    pub fn block_by_hash(&self, id: &Hash) -> Option<&Block> {
        self.blocks.get(id)
    }
    pub fn len(&self) -> usize {
        self.blocks.len()
    }
    pub fn is_empty(&self) -> bool {
        self.blocks.is_empty()
    }

    pub fn validate(&self, block: &Block) -> Result<Ledger> {
        if self.states.contains_key(&block.id()) {
            return Err(Error::Duplicate);
        }
        let mut next = self
            .states
            .get(&block.header.parent)
            .ok_or(Error::Parent)?
            .clone();
        next.apply(block)?;
        Ok(next)
    }

    pub fn preferred(&self, next: &Ledger) -> bool {
        next.chainwork > self.ledger().chainwork
            || (next.chainwork == self.ledger().chainwork && next.tip < self.best)
    }

    pub fn insert(&mut self, block: Block) -> Result<bool> {
        let next = self.validate(&block)?;
        let changed = self.preferred(&next);
        if changed {
            self.best = next.tip;
        }
        for tx in &block.transactions {
            self.transactions.entry(tx.id()).or_default().push(next.tip);
        }
        self.blocks.insert(next.tip, block);
        self.states.insert(next.tip, next);
        if changed {
            let mut id = self.best;
            let height = self.ledger().height;
            let removed: Vec<_> = self
                .canonical
                .range((
                    std::ops::Bound::Excluded(height),
                    std::ops::Bound::Unbounded,
                ))
                .map(|(_, id)| *id)
                .collect();
            for old in removed {
                self.index_address_block(old, false);
            }
            self.canonical.retain(|h, _| *h <= height);
            while let Some(block) = self.blocks.get(&id) {
                if self.canonical.get(&block.header.height) == Some(&id) {
                    break;
                }
                let height = block.header.height;
                let parent = block.header.parent;
                if let Some(old) = self.canonical.insert(height, id) {
                    self.index_address_block(old, false);
                }
                self.index_address_block(id, true);
                id = parent;
            }
        }
        Ok(changed)
    }

    pub fn canonical_block(&self, height: u64) -> Option<&Block> {
        self.canonical
            .get(&height)
            .and_then(|id| self.blocks.get(id))
    }

    fn index_address_block(&mut self, id: Hash, insert: bool) {
        let block = &self.blocks[&id];
        for (index, tx) in block.transactions.iter().enumerate() {
            if insert {
                self.confirmed.insert((block.header.height, index), id);
            } else {
                self.confirmed.remove(&(block.header.height, index));
            }
            for address in [tx.sender, tx.recipient] {
                let entries = self.addresses.entry(address).or_default();
                if insert {
                    entries.insert((block.header.height, index), id);
                } else {
                    entries.remove(&(block.header.height, index));
                }
                if entries.is_empty() {
                    self.addresses.remove(&address);
                }
            }
        }
    }

    /// Canonical transfers only, descending height and position; no chain scan.
    pub fn address_transfers(
        &self,
        address: &Hash,
        before: (u64, usize),
        limit: usize,
    ) -> Vec<(&Block, usize)> {
        self.addresses
            .get(address)
            .into_iter()
            .flat_map(|entries| entries.range(..before).rev().take(limit))
            .map(|((_, index), id)| (&self.blocks[id], *index))
            .collect()
    }

    /// Global canonical transfers, descending height and position; no chain scan.
    pub fn confirmed_transfers(&self, before: (u64, usize), limit: usize) -> Vec<(&Block, usize)> {
        self.confirmed
            .range(..before)
            .rev()
            .take(limit)
            .map(|((_, index), id)| (&self.blocks[id], *index))
            .collect()
    }

    /// Return a transaction's canonical inclusion, if any. Reorg-aware, no history scan.
    pub fn transaction_block(&self, id: &Hash) -> Option<&Block> {
        self.transactions.get(id)?.iter().find_map(|block_id| {
            let block = self.blocks.get(block_id)?;
            (self.canonical.get(&block.header.height) == Some(block_id)).then_some(block)
        })
    }
}
