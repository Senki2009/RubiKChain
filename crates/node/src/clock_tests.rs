use super::*;
use mining_jobs::{Work, WorkError};
use rubik_core::{monetary::MonetaryPolicy, timing::TimingConfig};
use std::time::Instant;

fn fixture(dir: &std::path::Path) -> (Node, Config) {
    let config = Config {
        api: None,
        database: dir.join("clock.redb").to_string_lossy().into_owned(),
        genesis: Genesis {
            timing: Some(TimingConfig { genesis_time: 1000 }),
            monetary_policy: Some(MonetaryPolicy::RubikCoinV1),
            chain_id: 94,
            difficulty_bits: 4,
            allocations: vec![],
        },
        miner: [1; 32],
        mining: true,
        mining_backend: MiningBackend::Cpu,
        tick_ms: 10,
        hashes_per_tick: 4096,
        pool_entries: 10,
        pool_bytes: 10000,
        queue_capacity: 16,
        stop_after_blocks: None,
        run_for_ms: None,
        network: None,
    };
    let node = Node {
        clock: clock::Clock::default(),
        store: ChainStore::open(&config.database, &config.genesis).unwrap(),
        pool: Mempool::new(10, 10000),
        candidate: None,
        jobs: mining_jobs::Jobs::default(),
        metrics: mining_metrics::MiningMetrics::new(true),
    };
    (node, config)
}

fn job_id(job: &serde_json::Value) -> Hash {
    hex::decode(job["job_id"].as_str().unwrap())
        .unwrap()
        .try_into()
        .unwrap()
}

fn solution(job: &serde_json::Value) -> u64 {
    let mut bytes = hex::decode(job["header_hex"].as_str().unwrap()).unwrap();
    let offset = job["nonce_offset"].as_u64().unwrap() as usize;
    let first: u64 = job["nonce_start"].as_str().unwrap().parse().unwrap();
    let last: u64 = job["nonce_end"].as_str().unwrap().parse().unwrap();
    let target: Hash = hex::decode(job["target"].as_str().unwrap())
        .unwrap()
        .try_into()
        .unwrap();
    (first..=last)
        .find(|nonce| {
            bytes[offset..offset + 8].copy_from_slice(&nonce.to_le_bytes());
            rubik_core::crypto::hash(&[&bytes]) <= target
        })
        .unwrap()
}

#[test]
fn admission_clock_changes_preserve_history_and_retry_exact_boundary() {
    let dir = tempfile::tempdir().unwrap();
    let (mut node, cfg) = fixture(dir.path());
    let original = node.store.ledger().clone();
    let mut block = Block::candidate_at(&original, cfg.miner, vec![], Some(1121)).unwrap();
    block.mine(100_000).unwrap();
    for time in [1000, 900, 1000] {
        node.clock.set([time]);
        assert!(node.accept(&block).is_err());
        assert_eq!(node.store.ledger(), &original);
        assert!(node.store.block_by_hash(&block.id()).is_none());
    }
    node.clock.set([1001]); // Exactly +120 is admissible.
    assert_eq!(node.accept(&block).unwrap(), block.id());
    let accepted = node.store.ledger().clone();
    for time in [500, 1120, 1121] {
        node.clock.set([time]);
        assert!(!node.mine_tick(&cfg).unwrap());
        assert_eq!(node.metrics.attempts, 0);
        assert_eq!(node.store.ledger(), &accepted);
    }
    node.clock.set([1122]);
    assert!(node.mine_tick(&cfg).unwrap());
    assert_eq!(node.status().last_timestamp, Some(1122));
    let expected = node.store.ledger().clone();
    drop(node);
    let store = ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
    assert_eq!(store.ledger(), &expected);
}

#[test]
fn cpu_clock_jumps_reset_nonce_and_wait_without_hashing() {
    let dir = tempfile::tempdir().unwrap();
    let (mut node, mut cfg) = fixture(dir.path());
    // Pick a deterministic fixture whose first two nonces fail at each time.
    cfg.miner = (0u8..=255)
        .map(|n| [n; 32])
        .find(|miner| {
            [1001, 1010, 1005].into_iter().all(|time| {
                let mut block =
                    Block::candidate_at(node.store.ledger(), *miner, vec![], Some(time)).unwrap();
                matches!(block.mine(2), Err(rubik_core::Error::MiningExhausted))
            })
        })
        .unwrap();
    cfg.hashes_per_tick = 1;
    node.clock.set([1001]);
    assert!(!node.mine_tick(&cfg).unwrap());
    assert!(!node.mine_tick(&cfg).unwrap());
    assert_eq!(node.candidate.as_ref().unwrap().header.nonce, 2);
    for time in [1010, 1005] {
        node.clock.set([time]);
        assert!(!node.mine_tick(&cfg).unwrap());
        let candidate = node.candidate.as_ref().unwrap();
        assert_eq!(candidate.header.timestamp, Some(time));
        assert_eq!(candidate.header.nonce, 1);
    }
    assert_eq!(node.metrics.attempts, 4);
    for time in [999, 1000] {
        node.clock.set([time]);
        assert!(!node.mine_tick(&cfg).unwrap());
        assert_eq!(node.metrics.attempts, 4);
        assert_eq!(node.store.ledger().height, 0);
    }
    cfg.hashes_per_tick = 4096;
    node.clock.set([1006]);
    assert!(node.mine_tick(&cfg).unwrap());
    assert_eq!(node.status().last_timestamp, Some(1006));
    assert_eq!(node.metrics.blocks_found, 1);
}

#[test]
fn clock_rollback_during_cpu_search_discards_future_solution_without_stopping() {
    let dir = tempfile::tempdir().unwrap();
    let (mut node, cfg) = fixture(dir.path());
    let original = node.store.ledger().clone();
    node.clock.set([2000, 1000]); // Clock rolls back between search and admission.
    assert!(!node
        .mine_tick(&cfg)
        .expect("clock rollback must not terminate the actor"));
    assert_eq!(node.store.ledger(), &original);
    assert!(node.candidate.is_none());
    assert!(node.metrics.attempts > 0);
    assert_eq!(node.metrics.blocks_found, 0);
    node.clock.set([1001]);
    assert!(node.mine_tick(&cfg).unwrap());
    assert_eq!(node.status().last_timestamp, Some(1001));
    assert_eq!(node.metrics.blocks_found, 1);
}

#[test]
fn worker_clock_jumps_recheck_timestamp_without_extending_monotonic_lease() {
    let dir = tempfile::tempdir().unwrap();
    let (mut node, mut cfg) = fixture(dir.path());
    cfg.mining_backend = MiningBackend::External;
    let instant = Instant::now();
    let original = node.store.ledger().clone();
    node.clock.set([2000]);
    let job = node.work(&cfg, true, Work::Issue, instant).unwrap();
    let id = job_id(&job);
    let nonce = solution(&job);
    node.clock.set([1000]);
    assert!(matches!(
        node.work(&cfg, true, Work::Check(id), instant),
        Err(WorkError::Conflict(_))
    ));
    assert!(matches!(
        node.work(&cfg, true, Work::Submit(id, nonce), instant),
        Err(WorkError::Conflict(_))
    ));
    assert_eq!(node.store.ledger(), &original);
    assert_eq!(node.jobs.accepted, 0);
    assert!(matches!(
        node.work(&cfg, true, Work::Issue, instant),
        Err(WorkError::Conflict(_))
    ));
    node.clock.set([1880]); // Original proof is now exactly +120 and still within its lease.
    assert!(node
        .work(
            &cfg,
            true,
            Work::Check(id),
            instant + Duration::from_secs(1)
        )
        .is_ok());
    node.work(
        &cfg,
        true,
        Work::Submit(id, nonce),
        instant + Duration::from_secs(1),
    )
    .unwrap();
    assert_eq!(node.status().last_timestamp, Some(2000));
    assert_eq!(node.jobs.accepted, 1);
    node.clock.set([2001]);
    let expiring = node
        .work(&cfg, true, Work::Issue, instant + Duration::from_secs(2))
        .unwrap();
    node.clock.set([50_000]); // Forward wall-clock jumps neither expire nor extend a lease.
    assert!(node
        .work(
            &cfg,
            true,
            Work::Check(job_id(&expiring)),
            instant + Duration::from_secs(3)
        )
        .is_ok());
    node.clock.set([2001]);
    let deadline = instant + Duration::from_secs(2) + mining_jobs::LEASE;
    assert!(matches!(
        node.work(
            &cfg,
            true,
            Work::Submit(job_id(&expiring), solution(&expiring)),
            deadline
        ),
        Err(WorkError::Conflict(_))
    ));
    assert_eq!(node.store.ledger().height, 1);
    let fresh = node.work(&cfg, true, Work::Issue, deadline).unwrap();
    assert_ne!(fresh["job_id"], expiring["job_id"]);
    node.clock.set([500]);
    assert!(node
        .work(&cfg, true, Work::Cancel(job_id(&fresh)), deadline)
        .is_ok());
}
