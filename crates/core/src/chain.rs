//! Validated branch snapshots and maximum-work fork choice.
use crate::{Block, Error, Genesis, Hash, Ledger, Result};
use std::collections::BTreeMap;

pub struct Chain {
    states: BTreeMap<Hash, Ledger>,
    blocks: BTreeMap<Hash, Block>,
    best: Hash,
}

impl Chain {
    pub fn new(genesis: &Genesis) -> Result<Self> {
        let ledger = genesis.ledger()?;
        let best = ledger.tip;
        Ok(Self {
            states: BTreeMap::from([(best, ledger)]),
            blocks: BTreeMap::new(),
            best,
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
        self.blocks.insert(next.tip, block);
        self.states.insert(next.tip, next);
        Ok(changed)
    }

    pub fn canonical_block(&self, height: u64) -> Option<&Block> {
        if height == 0 || height > self.ledger().height {
            return None;
        }
        let mut block = self.blocks.get(&self.best)?;
        while block.header.height > height {
            block = self.blocks.get(&block.header.parent)?;
        }
        Some(block)
    }
}
