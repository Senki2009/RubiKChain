//! A single writer owns the ledger. Blocks and tip are committed atomically.
use aether_core::{Block, Genesis, Ledger};
use redb::{Database, ReadableTable, ReadableTableMetadata, TableDefinition};
use std::path::Path;

const BLOCKS: TableDefinition<u64, &[u8]> = TableDefinition::new("blocks_v0");
const META: TableDefinition<&str, &[u8]> = TableDefinition::new("metadata_v0");
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

pub struct ChainStore {
    db: Database,
    ledger: Ledger,
}

impl ChainStore {
    pub fn open(path: impl AsRef<Path>, genesis: &Genesis) -> Result<Self> {
        let mut ledger = genesis.ledger()?;
        let db = Database::create(path)?;
        let write = db.begin_write()?;
        {
            let blocks = write.open_table(BLOCKS)?;
            let mut meta = write.open_table(META)?;
            let stored = meta.get("genesis")?.map(|v| v.value().to_vec());
            match stored {
                Some(id) if id != ledger.tip => return Err("genesis mismatch".into()),
                Some(_) => {}
                None => {
                    if !blocks.is_empty()? {
                        return Err("missing genesis metadata".into());
                    }
                    meta.insert("genesis", ledger.tip.as_slice())?;
                    meta.insert("tip", ledger.tip.as_slice())?;
                }
            }
        }
        write.commit()?;
        {
            let read = db.begin_read()?;
            let blocks = read.open_table(BLOCKS)?;
            for row in blocks.iter()? {
                let (height, bytes) = row?;
                let block = aether_core::wire::block(bytes.value())?;
                if height.value() != block.header.height {
                    return Err("corrupt block index".into());
                }
                ledger.apply(&block)?;
            }
            let meta = read.open_table(META)?;
            if meta.get("tip")?.ok_or("missing tip")?.value() != ledger.tip {
                return Err("tip mismatch".into());
            }
        }
        Ok(Self { db, ledger })
    }

    pub fn ledger(&self) -> &Ledger {
        &self.ledger
    }

    pub fn append(&mut self, block: &Block) -> Result<()> {
        let bytes = serde_json::to_vec(block)?;
        aether_core::wire::block(&bytes)?;
        let mut next = self.ledger.clone();
        next.apply(block)?;
        let write = self.db.begin_write()?;
        {
            let mut blocks = write.open_table(BLOCKS)?;
            blocks.insert(next.height, bytes.as_slice())?;
            let mut meta = write.open_table(META)?;
            meta.insert("tip", next.tip.as_slice())?;
        }
        write.commit()?;
        self.ledger = next;
        Ok(())
    }

    pub fn block(&self, height: u64) -> Result<Option<Block>> {
        let read = self.db.begin_read()?;
        let table = read.open_table(BLOCKS)?;
        let value = table.get(height)?;
        value
            .map(|v| aether_core::wire::block(v.value()).map_err(Into::into))
            .transpose()
    }
}
