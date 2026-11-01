//! Validated branch snapshots and maximum-work fork choice.
use crate::{Block, Error, Genesis, Hash, Ledger, Result};
use std::collections::BTreeMap;

pub struct Chain {
    states: BTreeMap<Hash, Ledger>,
    blocks: BTreeMap<Hash, Block>,
    best: Hash,
    canonical: BTreeMap<u64, Hash>,
    transactions: BTreeMap<Hash, Vec<Hash>>,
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
            self.canonical.retain(|h, _| *h <= height);
            while let Some(block) = self.blocks.get(&id) {
                if self.canonical.get(&block.header.height) == Some(&id) {
                    break;
                }
                self.canonical.insert(block.header.height, id);
                id = block.header.parent;
            }
        }
        Ok(changed)
    }

    pub fn canonical_block(&self, height: u64) -> Option<&Block> {
        self.canonical
            .get(&height)
            .and_then(|id| self.blocks.get(id))
    }

    /// Return a transaction's canonical inclusion, if any. Reorg-aware, no history scan.
    pub fn transaction_block(&self, id: &Hash) -> Option<&Block> {
        self.transactions.get(id)?.iter().find_map(|block_id| {
            let block = self.blocks.get(block_id)?;
            (self.canonical.get(&block.header.height) == Some(block_id)).then_some(block)
        })
    }
}
