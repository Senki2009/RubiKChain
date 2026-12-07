//! Single-writer node actor; local commands and libp2p share consensus validation.
use rubik_core::{mempool::Mempool, Address, Block, Genesis, Hash, Transaction};
use rubik_storage::ChainStore;
use serde::{Deserialize, Serialize};
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinHandle,
    time::{Duration, MissedTickBehavior},
};

type Reply<T> = oneshot::Sender<Result<T, String>>;
pub mod api;
mod clock;
#[cfg(test)]
mod clock_network_tests;
#[cfg(test)]
mod clock_tests;
mod identity;
mod mining_jobs;
mod mining_metrics;
pub mod network;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MiningBackend {
    #[default]
    Cpu,
    External,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(default)]
    pub api: Option<api::ApiConfig>,
    pub database: String,
    pub genesis: Genesis,
    pub miner: Address,
    pub mining: bool,
    #[serde(default)]
    pub mining_backend: MiningBackend,
    pub tick_ms: u64,
    pub hashes_per_tick: u64,
    pub pool_entries: usize,
    pub pool_bytes: usize,
    pub queue_capacity: usize,
    pub stop_after_blocks: Option<u64>,
    #[serde(default)]
    pub network: Option<network::NetworkConfig>,
    #[serde(default)]
    pub run_for_ms: Option<u64>,
}

impl Config {
    pub fn validate(&self) -> Result<(), String> {
        if let Some(api) = &self.api {
            api.validate()?;
        }
        self.genesis.ledger().map_err(|e| e.to_string())?;
        if let Some(network) = &self.network {
            network.validate()?;
        }
        if self.database.is_empty()
            || !(10..=60_000).contains(&self.tick_ms)
            || !(1..=4096).contains(&self.hashes_per_tick)
            || !(1..=4096).contains(&self.pool_entries)
            || !(4096..=16 * 1024 * 1024).contains(&self.pool_bytes)
            || !(1..=128).contains(&self.queue_capacity)
            || self.stop_after_blocks == Some(0)
            || self
                .run_for_ms
                .is_some_and(|ms| !(100..=86_400_000).contains(&ms))
        {
            return Err("invalid node resource limits".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Status {
    pub next_work: u128,
    pub next_target: Hash,
    pub last_timestamp: Option<u64>,
    pub height: u64,
    pub tip: Hash,
    pub chainwork: u128,
    pub pending: usize,
    pub pending_bytes: usize,
    pub state_root: Hash,
    pub peers: usize,
    pub listen_addresses: Vec<String>,
    pub peer_id: Option<String>,
    pub rejected_messages: u64,
}

enum Command {
    Query(api::Read, Reply<serde_json::Value>),
    Submit(Vec<u8>, Reply<Hash>),
    Import(Vec<u8>, Reply<Hash>),
    Status(Reply<Status>),
    Account(Address, Reply<Option<rubik_core::Account>>),
    Mining(bool, Reply<()>),
    MiningStatus(Reply<serde_json::Value>),
    ConfigureMining(api::MiningInput, Reply<serde_json::Value>),
    Work(mining_jobs::Work, Reply<mining_jobs::WorkResult>),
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
    pub async fn account(&self, address: Address) -> Result<Option<rubik_core::Account>, String> {
        self.request(|reply| Command::Account(address, reply)).await
    }
    pub async fn set_mining(&self, enabled: bool) -> Result<(), String> {
        self.request(|reply| Command::Mining(enabled, reply)).await
    }
}

struct Node {
    clock: clock::Clock,
    jobs: mining_jobs::Jobs,
    metrics: mining_metrics::MiningMetrics,
    store: ChainStore,
    pool: Mempool,
    candidate: Option<Block>,
}
impl Node {
    fn mining_status(&self, config: &Config, enabled: bool) -> serde_json::Value {
        serde_json::json!({
            "enabled": enabled, "miner": hex::encode(config.miner),
            "tick_ms": config.tick_ms, "hashes_per_tick": config.hashes_per_tick,
            "backend": config.mining_backend, "telemetry": self.metrics.snapshot(std::time::Instant::now()),
            "external_blocks_accepted": self.jobs.accepted.to_string()
        })
    }
    fn status(&self) -> Status {
        let ledger = self.store.ledger();
        Status {
            next_work: ledger.block_work().expect("validated difficulty"),
            next_target: ledger.target().expect("validated difficulty"),
            last_timestamp: ledger.timing.as_ref().map(|t| t.last_time),
            height: ledger.height,
            tip: ledger.tip,
            chainwork: ledger.chainwork,
            pending: self.pool.len(),
            pending_bytes: self.pool.bytes(),
            state_root: ledger.state_root(),
            peers: 0,
            listen_addresses: vec![],
            peer_id: None,
            rejected_messages: 0,
        }
    }
    fn accept(&mut self, block: &Block) -> Result<Hash, String> {
        let now = if block.header.timestamp.is_some() {
            self.clock.now()?
        } else {
            0
        };
        self.accept_at(block, now)
    }
    fn accept_at(&mut self, block: &Block, now: u64) -> Result<Hash, String> {
        if block.header.timestamp.is_some() {
            rubik_core::timing::check_future(block.header.timestamp, now)
                .map_err(|e| e.to_string())?;
        }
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
            self.jobs.invalidate();
            tracing::info!(event="tip_changed", height=self.store.ledger().height, tip=%hex::encode(self.store.ledger().tip), pending=self.pool.len());
        }
        Ok(block.id())
    }
    fn mine_tick(&mut self, config: &Config) -> Result<bool, String> {
        let timestamp = if let Some(timing) = &self.store.ledger().timing {
            let now = self.clock.now()?;
            if now <= timing.last_time {
                return Ok(false);
            }
            Some(now)
        } else {
            None
        };
        if self.candidate.is_none() {
            let transfers = self.pool.select(self.store.ledger(), config.miner, 1024);
            self.candidate = Some(
                Block::candidate_at(self.store.ledger(), config.miner, transfers, timestamp)
                    .map_err(|e| e.to_string())?,
            );
        }
        let candidate = self.candidate.as_mut().ok_or("missing mining candidate")?;
        if candidate.header.timestamp != timestamp {
            candidate.header.timestamp = timestamp;
            candidate.header.nonce = 0;
        }
        let first_nonce = candidate.header.nonce;
        let result = candidate.mine(config.hashes_per_tick);
        self.metrics.attempts +=
            mining_metrics::attempted(first_nonce, candidate.header.nonce, config.hashes_per_tick);
        match result {
            Ok(()) => {
                let block = self.candidate.take().ok_or("missing solved block")?;
                let now = if block.header.timestamp.is_some() {
                    self.clock.now()?
                } else {
                    0
                };
                // A clock rollback during hashing can make our own solution too
                // far ahead. Discard it and retry on a later tick, without stopping
                // the actor. Validate against this same admission-time reading.
                if rubik_core::timing::check_future(block.header.timestamp, now).is_err() {
                    return Ok(false);
                }
                self.accept_at(&block, now)?;
                self.metrics.blocks_found += 1;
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
    start_with_clock(config, clock::Clock::default())
}

fn start_with_clock(
    mut config: Config,
    clock: clock::Clock,
) -> Result<(Handle, JoinHandle<Result<Status, String>>), String> {
    config.validate()?;
    if let Some(path) = config
        .network
        .as_mut()
        .and_then(|net| net.identity_file.as_mut())
    {
        if std::path::Path::new(path).is_relative() {
            *path = std::path::Path::new(&config.database)
                .parent()
                .unwrap_or(std::path::Path::new("."))
                .join(&*path)
                .to_string_lossy()
                .into_owned();
        }
    }
    let store = ChainStore::open(&config.database, &config.genesis).map_err(|e| e.to_string())?;
    let mut node = Node {
        clock,
        jobs: mining_jobs::Jobs::default(),
        metrics: mining_metrics::MiningMetrics::new(
            config.mining && config.mining_backend == MiningBackend::Cpu,
        ),
        store,
        pool: Mempool::new(config.pool_entries, config.pool_bytes),
        candidate: None,
    };
    let (sender, mut receiver) = mpsc::channel(config.queue_capacity);
    let mut network = config
        .network
        .as_ref()
        .map(|net| network::Network::new(net, &config.genesis))
        .transpose()?;
    let task = tokio::spawn(async move {
        let mut tick = tokio::time::interval_at(
            tokio::time::Instant::now() + Duration::from_millis(config.tick_ms),
            Duration::from_millis(config.tick_ms),
        );
        tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut mined = 0u64;
        let mut mining = config.mining;
        let mut network_tick = tokio::time::interval(Duration::from_millis(100));
        network_tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let deadline = async {
            match config.run_for_ms {
                Some(ms) => tokio::time::sleep(Duration::from_millis(ms)).await,
                None => std::future::pending::<()>().await,
            }
        };
        tokio::pin!(deadline);
        tracing::info!(
            event = "node_started",
            height = node.store.ledger().height,
            mining = config.mining
        );
        loop {
            tokio::select! {
                command = receiver.recv() => match command {
                    Some(Command::Query(query, reply)) => {
                        let _ = reply.send(api::read(&node, query));
                    }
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
                    Some(Command::Status(reply)) => {
                        let mut status = node.status();
                        if let Some(net) = &network { net.decorate(&mut status); }
                        let _ = reply.send(Ok(status));
                    }
                    Some(Command::Account(address, reply)) => {
                        let _ = reply.send(Ok(node.store.ledger().state.0.get(&address).cloned()));
                    }
                    Some(Command::Mining(enabled, reply)) => {
                        node.metrics.set_enabled(enabled && config.mining_backend == MiningBackend::Cpu, std::time::Instant::now());
                        if !enabled { node.jobs.invalidate(); }
                        mining = enabled;
                        node.candidate = None;
                        let _ = reply.send(Ok(()));
                    }
                    Some(Command::MiningStatus(reply)) => {
                        let _ = reply.send(Ok(node.mining_status(&config, mining)));
                    }
                    Some(Command::Work(work, reply)) => {
                        let result = node.work(&config, mining, work, std::time::Instant::now());
                        let accepted = result.as_ref().is_ok_and(|v| v["accepted"] == true);
                        let _ = reply.send(Ok(result));
                        if accepted {
                            mined += 1;
                            if config.stop_after_blocks.is_some_and(|limit| mined >= limit) { break; }
                        }
                    }
                    Some(Command::ConfigureMining(input, reply)) => {
                        if let Some(ms) = input.tick_ms {
                            config.tick_ms = ms;
                            tick = tokio::time::interval_at(tokio::time::Instant::now() + Duration::from_millis(ms), Duration::from_millis(ms));
                            tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
                        }
                        if let Some(hashes) = input.hashes_per_tick { config.hashes_per_tick = hashes; }
                        if let Some(enabled) = input.enabled {
                            node.metrics.set_enabled(enabled && config.mining_backend == MiningBackend::Cpu, std::time::Instant::now());
                            if !enabled { node.jobs.invalidate(); }
                            mining = enabled;
                            node.candidate = None;
                        }
                        let _ = reply.send(Ok(node.mining_status(&config, mining)));
                    }
                    Some(Command::Shutdown(reply)) => { let _ = reply.send(Ok(())); break; }
                    None => break,
                },
                _ = &mut deadline => break,
                event = async {
                    match &mut network {
                        Some(net) => net.next().await,
                        None => std::future::pending().await,
                    }
                } => {
                    if let Some(net) = &mut network {
                        net.on_event(event, &mut node);
                        if let Some(error) = net.take_error() { return Err(error); }
                    }
                },
                _ = network_tick.tick(), if network.is_some() => {
                    if let Some(net) = &mut network { net.maintain(&node); }
                },
                _ = tick.tick(), if mining && config.mining_backend == MiningBackend::Cpu => {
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
        let mut status = node.status();
        if let Some(net) = &network {
            net.decorate(&mut status);
        }
        Ok(status)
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
            timing: None,
            monetary_policy: None,
            chain_id: 1,
            difficulty_bits: 4,
            allocations: vec![],
        };
        let store = ChainStore::open(dir.path().join("node.redb"), &genesis).unwrap();
        let candidate = Block::candidate(store.ledger(), [1; 32], vec![]).unwrap();
        let mut other = Block::candidate(store.ledger(), [2; 32], vec![]).unwrap();
        other.mine(100_000).unwrap();
        let mut node = Node {
            clock: clock::Clock::default(),
            jobs: mining_jobs::Jobs::default(),
            metrics: mining_metrics::MiningMetrics::new(false),
            store,
            pool: Mempool::new(10, 100_000),
            candidate: Some(candidate),
        };
        node.accept(&other).unwrap();
        assert!(node.candidate.is_none());
        assert_eq!(node.store.ledger().tip, other.id());
        assert_eq!(node.metrics.attempts, 0);
        assert_eq!(node.metrics.blocks_found, 0);
    }

    #[test]
    fn mining_counts_actual_nonce_search_not_the_budget() {
        let dir = tempfile::tempdir().unwrap();
        let genesis = Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 93,
            difficulty_bits: 4,
            allocations: vec![],
        };
        let store = ChainStore::open(dir.path().join("counts.redb"), &genesis).unwrap();
        let mut expected = Block::candidate(store.ledger(), [1; 32], vec![]).unwrap();
        expected.mine(100_000).unwrap();
        let count = expected.header.nonce as u128 + 1;
        let mut node = Node {
            clock: clock::Clock::default(),
            jobs: mining_jobs::Jobs::default(),
            store,
            pool: Mempool::new(10, 10000),
            candidate: None,
            metrics: mining_metrics::MiningMetrics::new(true),
        };
        let config = Config {
            api: None,
            database: String::new(),
            genesis,
            miner: [1; 32],
            mining: true,
            mining_backend: Default::default(),
            tick_ms: 10,
            hashes_per_tick: 1,
            pool_entries: 10,
            pool_bytes: 10000,
            queue_capacity: 16,
            stop_after_blocks: None,
            run_for_ms: None,
            network: None,
        };
        for _ in 0..count - 1 {
            assert!(!node.mine_tick(&config).unwrap());
        }
        assert!(node.mine_tick(&config).unwrap());
        assert_eq!(node.metrics.attempts, count);
        assert_eq!(node.metrics.blocks_found, 1);
        assert_eq!(node.store.ledger().tip, expected.id());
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
