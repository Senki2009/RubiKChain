//! Durable arrival log of validated branches, with atomic canonical-tip updates.
use redb::{Database, ReadableTable, ReadableTableMetadata, TableDefinition};
use rubik_core::{chain::Chain, Block, Genesis, Hash, Ledger};
use std::path::Path;

// Keep table names to detect and reject incompatible existing genesis metadata.
const BLOCKS: TableDefinition<u64, &[u8]> = TableDefinition::new("blocks_v0");
const META: TableDefinition<&str, &[u8]> = TableDefinition::new("metadata_v0");
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

pub struct ChainStore {
    db: Database,
    chain: Chain,
}

impl ChainStore {
    pub fn open(path: impl AsRef<Path>, genesis: &Genesis) -> Result<Self> {
        let mut chain = Chain::new(genesis)?;
        let db = Database::create(path)?;
        let write = db.begin_write()?;
        {
            let blocks = write.open_table(BLOCKS)?;
            let mut meta = write.open_table(META)?;
            let stored = meta.get("genesis")?.map(|v| v.value().to_vec());
            match stored {
                Some(id) if id != chain.ledger().tip => {
                    return Err("genesis mismatch: use a new RubiKChain PoW database".into())
                }
                Some(_) => {}
                None => {
                    if !blocks.is_empty()? {
                        return Err("missing genesis metadata".into());
                    }
                    meta.insert("genesis", chain.ledger().tip.as_slice())?;
                    meta.insert("tip", chain.ledger().tip.as_slice())?;
                }
            }
        }
        write.commit()?;
        {
            let read = db.begin_read()?;
            let blocks = read.open_table(BLOCKS)?;
            for row in blocks.iter()? {
                let (sequence, bytes) = row?;
                if sequence.value() != chain.len() as u64 + 1 {
                    return Err("corrupt arrival index".into());
                }
                chain.insert(rubik_core::wire::block(bytes.value())?)?;
            }
            let meta = read.open_table(META)?;
            if meta.get("tip")?.ok_or("missing tip")?.value() != chain.ledger().tip {
                return Err("tip mismatch".into());
            }
        }
        Ok(Self { db, chain })
    }

    pub fn transaction_block(&self, id: &Hash) -> Option<&Block> {
        self.chain.transaction_block(id)
    }
    pub fn confirmed_transfers(&self, before: (u64, usize), limit: usize) -> Vec<(&Block, usize)> {
        self.chain.confirmed_transfers(before, limit)
    }

    pub fn address_transfers(
        &self,
        address: &Hash,
        before: (u64, usize),
        limit: usize,
    ) -> Vec<(&Block, usize)> {
        self.chain.address_transfers(address, before, limit)
    }

    pub fn ledger(&self) -> &Ledger {
        self.chain.ledger()
    }
    pub fn state_at(&self, id: &Hash) -> Option<&Ledger> {
        self.chain.state_at(id)
    }
    pub fn block_by_hash(&self, id: &Hash) -> Option<&Block> {
        self.chain.block_by_hash(id)
    }

    /// Accept a tip extension or valid side branch. Unknown parents must be fetched first.
    pub fn append(&mut self, block: &Block) -> Result<()> {
        let bytes = serde_json::to_vec(block)?;
        rubik_core::wire::block(&bytes)?;
        let next = self.chain.validate(block)?;
        let best = if self.chain.preferred(&next) {
            next.tip
        } else {
            self.ledger().tip
        };
        let sequence = (self.chain.len() as u64)
            .checked_add(1)
            .ok_or("arrival index overflow")?;
        let write = self.db.begin_write()?;
        {
            write
                .open_table(BLOCKS)?
                .insert(sequence, bytes.as_slice())?;
            write.open_table(META)?.insert("tip", best.as_slice())?;
        }
        write.commit()?;
        // Revalidation is deterministic and chain is unchanged since validate().
        self.chain.insert(block.clone())?;
        Ok(())
    }

    pub fn block(&self, height: u64) -> Result<Option<Block>> {
        Ok(self.chain.canonical_block(height).cloned())
    }
}
