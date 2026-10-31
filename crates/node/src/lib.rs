//! Single-writer local node actor. Network adapters will use the same bounded handle.
use rubik_core::{mempool::Mempool, Address, Block, Genesis, Hash, Transaction};
use rubik_storage::ChainStore;
use serde::{Deserialize, Serialize};
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinHandle,
    time::{Duration, MissedTickBehavior},
};

type Reply<T> = oneshot::Sender<Result<T, String>>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub database: String,
    pub genesis: Genesis,
    pub miner: Address,
    pub mining: bool,
    pub tick_ms: u64,
    pub hashes_per_tick: u64,
    pub pool_entries: usize,
    pub pool_bytes: usize,
    pub queue_capacity: usize,
    pub stop_after_blocks: Option<u64>,
}

impl Config {
    pub fn validate(&self) -> Result<(), String> {
        self.genesis.ledger().map_err(|e| e.to_string())?;
        if self.database.is_empty()
            || !(10..=60_000).contains(&self.tick_ms)
            || !(1..=4096).contains(&self.hashes_per_tick)
            || !(1..=4096).contains(&self.pool_entries)
            || !(4096..=16 * 1024 * 1024).contains(&self.pool_bytes)
            || !(1..=128).contains(&self.queue_capacity)
            || self.stop_after_blocks == Some(0)
        {
            return Err("invalid node resource limits".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Status {
    pub height: u64,
    pub tip: Hash,
    pub chainwork: u128,
    pub pending: usize,
    pub pending_bytes: usize,
}

enum Command {
    Submit(Vec<u8>, Reply<Hash>),
    Import(Vec<u8>, Reply<Hash>),
    Status(Reply<Status>),
    Shutdown(Reply<()>),
}

#[derive(Clone)]
pub struct Handle {
    sender: mpsc::Sender<Command>,
}
impl Handle {
    async fn request<T>(&self, build: impl FnOnce(Reply<T>) -> Command) -> Result<T, String> {
        let (sender, receiver) = oneshot::channel();
        self.sender
            .try_send(build(sender))
            .map_err(|_| "node queue full or closed".to_string())?;
        receiver.await.map_err(|_| "node stopped".to_string())?
    }
    pub async fn submit(&self, bytes: Vec<u8>) -> Result<Hash, String> {
        if bytes.len() > 4096 {
            return Err("transaction too large".into());
        }
        self.request(|reply| Command::Submit(bytes, reply)).await
    }
    pub async fn import(&self, bytes: Vec<u8>) -> Result<Hash, String> {
        if bytes.len() > 1024 * 1024 {
            return Err("block too large".into());
        }
        self.request(|reply| Command::Import(bytes, reply)).await
    }
    pub async fn status(&self) -> Result<Status, String> {
        self.request(Command::Status).await
    }
    pub async fn shutdown(&self) -> Result<(), String> {
        self.request(Command::Shutdown).await
    }
}

struct Node {
    store: ChainStore,
    pool: Mempool,
    candidate: Option<Block>,
}
impl Node {
    fn status(&self) -> Status {
        let ledger = self.store.ledger();
        Status {
            height: ledger.height,
            tip: ledger.tip,
            chainwork: ledger.chainwork,
            pending: self.pool.len(),
            pending_bytes: self.pool.bytes(),
        }
    }
    fn accept(&mut self, block: &Block) -> Result<Hash, String> {
        let mut old = self.store.ledger().tip;
        self.store.append(block).map_err(|e| e.to_string())?;
        let mut new = self.store.ledger().tip;
        if old != new {
            let mut disconnected = Vec::<Transaction>::new();
            while old != new {
                let old_height = self.store.state_at(&old).ok_or("missing old state")?.height;
                let new_height = self.store.state_at(&new).ok_or("missing new state")?.height;
                if old_height >= new_height {
                    let block = self.store.block_by_hash(&old).ok_or("missing old block")?;
                    disconnected.extend(block.transactions.clone());
                    old = block.header.parent;
                } else {
                    new = self
                        .store
                        .block_by_hash(&new)
                        .ok_or("missing new block")?
                        .header
                        .parent;
                }
            }
            self.pool.reconcile(self.store.ledger(), disconnected);
            self.candidate = None;
            tracing::info!(event="tip_changed", height=self.store.ledger().height, tip=%hex::encode(self.store.ledger().tip), pending=self.pool.len());
        }
        Ok(block.id())
    }
    fn mine_tick(&mut self, config: &Config) -> Result<bool, String> {
        if self.candidate.is_none() {
            let transfers = self.pool.select(self.store.ledger(), config.miner, 1024);
            self.candidate = Some(
                Block::candidate(self.store.ledger(), config.miner, transfers)
                    .map_err(|e| e.to_string())?,
            );
        }
        let candidate = self.candidate.as_mut().ok_or("missing mining candidate")?;
        match candidate.mine(config.hashes_per_tick) {
            Ok(()) => {
                let block = self.candidate.take().ok_or("missing solved block")?;
                self.accept(&block)?;
                Ok(true)
            }
            Err(rubik_core::Error::MiningExhausted) => {
                if candidate.header.nonce == u64::MAX {
                    return Err("nonce space exhausted".into());
                }
                Ok(false)
            }
            Err(error) => Err(error.to_string()),
        }
    }
}

pub fn start(config: Config) -> Result<(Handle, JoinHandle<Result<Status, String>>), String> {
    config.validate()?;
    let store = ChainStore::open(&config.database, &config.genesis).map_err(|e| e.to_string())?;
    let mut node = Node {
        store,
        pool: Mempool::new(config.pool_entries, config.pool_bytes),
        candidate: None,
    };
    let (sender, mut receiver) = mpsc::channel(config.queue_capacity);
    let task = tokio::spawn(async move {
        let mut tick = tokio::time::interval_at(
            tokio::time::Instant::now() + Duration::from_millis(config.tick_ms),
            Duration::from_millis(config.tick_ms),
        );
        tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut mined = 0u64;
        tracing::info!(
            event = "node_started",
            height = node.store.ledger().height,
            mining = config.mining
        );
        loop {
            tokio::select! {
                command = receiver.recv() => match command {
                    Some(Command::Submit(bytes, reply)) => {
                        let result = rubik_core::wire::transaction(&bytes).map_err(|e| e.to_string())
                            .and_then(|tx| node.pool.insert(tx, node.store.ledger()).map_err(|e| e.to_string()));
                        if result.is_ok() { node.candidate = None; }
                        let _ = reply.send(result);
                    }
                    Some(Command::Import(bytes, reply)) => {
                        let result = rubik_core::wire::block(&bytes).map_err(|e| e.to_string()).and_then(|block| node.accept(&block));
                        let _ = reply.send(result);
                    }
                    Some(Command::Status(reply)) => { let _ = reply.send(Ok(node.status())); }
                    Some(Command::Shutdown(reply)) => { let _ = reply.send(Ok(())); break; }
                    None => break,
                },
                _ = tick.tick(), if config.mining => {
                    if node.mine_tick(&config)? {
                        mined += 1;
                        if config.stop_after_blocks.is_some_and(|limit| mined >= limit) { break; }
                    }
                }
            }
        }
        tracing::info!(
            event = "node_stopped",
            height = node.store.ledger().height,
            pending = node.pool.len()
        );
        Ok(node.status())
    });
    Ok((Handle { sender }, task))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn canonical_tip_change_discards_previous_mining_candidate() {
        let dir = tempfile::tempdir().unwrap();
        let genesis = Genesis {
            chain_id: 1,
            difficulty_bits: 4,
            allocations: vec![],
        };
        let store = ChainStore::open(dir.path().join("node.redb"), &genesis).unwrap();
        let candidate = Block::candidate(store.ledger(), [1; 32], vec![]).unwrap();
        let mut other = Block::candidate(store.ledger(), [2; 32], vec![]).unwrap();
        other.mine(100_000).unwrap();
        let mut node = Node {
            store,
            pool: Mempool::new(10, 100_000),
            candidate: Some(candidate),
        };
        node.accept(&other).unwrap();
        assert!(node.candidate.is_none());
        assert_eq!(node.store.ledger().tip, other.id());
    }

    #[tokio::test]
    async fn command_queue_rejects_excess_requests_without_unbounded_waiters() {
        let (sender, _receiver) = mpsc::channel(1);
        let handle = Handle { sender };
        let (reply, _) = oneshot::channel();
        handle.sender.try_send(Command::Status(reply)).unwrap();
        assert_eq!(
            handle.status().await.unwrap_err(),
            "node queue full or closed"
        );
    }
}
