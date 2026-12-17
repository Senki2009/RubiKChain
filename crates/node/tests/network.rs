use ed25519_dalek::SigningKey;
use rubik_core::{Block, Genesis, Transaction};
use rubik_node::{network::NetworkConfig, start, Config, Handle};
use tokio::time::{sleep, timeout, Duration};

#[path = "support/partition.rs"]
mod partition;

// Each scenario runs concurrent nodes; serialize scenarios to avoid competing
// fsync-heavy databases turning wall-clock network deadlines into disk benchmarks.
static NETWORK_SCENARIO: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn config(dir: &std::path::Path, name: &str, seeds: Vec<String>) -> Config {
    Config {
        api: None,
        database: dir
            .join(format!("{name}.redb"))
            .to_string_lossy()
            .into_owned(),
        genesis: Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 42,
            difficulty_bits: 4,
            allocations: vec![(
                SigningKey::from_bytes(&[1; 32]).verifying_key().to_bytes(),
                1000,
            )],
        },
        miner: [3; 32],
        mining: false,
        mining_backend: Default::default(),
        tick_ms: 30,
        hashes_per_tick: 64,
        pool_entries: 100,
        pool_bytes: 100_000,
        queue_capacity: 16,
        stop_after_blocks: None,
        run_for_ms: None,
        network: Some(NetworkConfig {
            identity_file: None,
            listen: "/ip4/127.0.0.1/tcp/0".into(),
            bootstrap: seeds,
            mdns: false,
            sync_ms: 100,
            max_peers: 8,
        }),
    }
}
async fn address(handle: &Handle) -> String {
    timeout(Duration::from_secs(10), async {
        loop {
            if let Some(address) = handle.status().await.unwrap().listen_addresses.first() {
                return address.clone();
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap()
}
async fn wait_tip(handle: &Handle, tip: rubik_core::Hash) {
    // A peer cooldown alone lasts 30 seconds. Leave a bounded recovery window
    // for redial plus durable imports on slower CI disks; this is not an SLA.
    let mut last = None;
    let result = timeout(Duration::from_secs(60), async {
        loop {
            let status = handle.status().await.unwrap();
            let ready = status.tip == tip;
            last = Some(status);
            if ready {
                return;
            }
            sleep(Duration::from_millis(30)).await;
        }
    })
    .await;
    assert!(
        result.is_ok(),
        "node failed to synchronize tip {}; last={last:?}",
        hex::encode(tip)
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rubikcoin_observer_recovers_maturity_and_relays_spend_after_restart() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    use rubik_core::monetary::{MonetaryPolicy, INITIAL_SUBSIDY, MATURITY};
    let dir = tempfile::tempdir().unwrap();
    let key = SigningKey::from_bytes(&[11; 32]);
    let miner = key.verifying_key().to_bytes();
    let mut miner_cfg = config(dir.path(), "coin_miner", vec![]);
    miner_cfg.genesis.monetary_policy = Some(MonetaryPolicy::RubikCoinV1);
    miner_cfg.genesis.allocations.clear();
    miner_cfg.genesis.difficulty_bits = 1;
    miner_cfg.miner = miner;
    miner_cfg.tick_ms = 10;
    miner_cfg.hashes_per_tick = 256;
    let (a, a_task) = start(miner_cfg.clone()).unwrap();
    let mut observer_cfg = miner_cfg.clone();
    observer_cfg.database = dir
        .path()
        .join("coin_observer.redb")
        .to_string_lossy()
        .into_owned();
    observer_cfg.network.as_mut().unwrap().bootstrap = vec![address(&a).await];
    let (b, b_task) = start(observer_cfg.clone()).unwrap();

    async fn mine_to(handle: &Handle, height: u64) {
        handle.set_mining(true).await.unwrap();
        timeout(Duration::from_secs(20), async {
            while handle.status().await.unwrap().height < height {
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("mining failed to reach target height");
        handle.set_mining(false).await.unwrap();
    }
    mine_to(&a, 35).await;
    let before = a.status().await.unwrap();
    assert!(before.height < MATURITY);
    wait_tip(&b, before.tip).await;
    assert_eq!(b.status().await.unwrap().state_root, before.state_root);
    assert_eq!(
        b.account(miner)
            .await
            .unwrap()
            .map(|v| v.balance)
            .unwrap_or(0),
        0
    );
    b.shutdown().await.unwrap();
    b_task.await.unwrap().unwrap();
    drop(b);

    // More than one synchronization batch is missed, including reward maturity.
    mine_to(&a, MATURITY + 10).await;
    let after = a.status().await.unwrap();
    assert!(after.height - before.height > 16);
    let (b, b_task) = start(observer_cfg.clone()).unwrap();
    wait_tip(&b, after.tip).await;
    let recovered = b.status().await.unwrap();
    assert_eq!(recovered.height, after.height);
    assert_eq!(recovered.chainwork, after.chainwork);
    assert_eq!(recovered.state_root, after.state_root);
    assert_eq!(
        b.account(miner).await.unwrap().unwrap().balance,
        (after.height - MATURITY) * INITIAL_SUBSIDY
    );

    // Submit to the recovered observer: the miner must receive it over P2P.
    let tx = Transaction::sign(
        &key,
        miner_cfg.genesis.chain_id,
        [12; 32],
        125_000_000,
        1,
        0,
    );
    b.submit(serde_json::to_vec(&tx).unwrap()).await.unwrap();
    a.set_mining(true).await.unwrap();
    timeout(Duration::from_secs(15), async {
        while !a
            .account([12; 32])
            .await
            .unwrap()
            .is_some_and(|v| v.balance == 125_000_000)
        {
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("recovered observer did not relay the transfer");
    a.set_mining(false).await.unwrap();
    let final_status = a.status().await.unwrap();
    wait_tip(&b, final_status.tip).await;
    assert_eq!(
        b.account([12; 32]).await.unwrap().unwrap().balance,
        125_000_000
    );
    assert_eq!(b.account(miner).await.unwrap().unwrap().nonce, 1);
    for handle in [&a, &b] {
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    drop((a, b));

    // Replay both persisted databases: equality includes issuance and locked rewards.
    let miner_store =
        rubik_storage::ChainStore::open(&miner_cfg.database, &miner_cfg.genesis).unwrap();
    let observer_store =
        rubik_storage::ChainStore::open(&observer_cfg.database, &observer_cfg.genesis).unwrap();
    assert_eq!(miner_store.ledger(), observer_store.ledger());
    assert_eq!(observer_store.ledger().tip, final_status.tip);
    assert_eq!(
        observer_store.ledger().state.0[&miner].balance,
        (final_status.height - MATURITY) * INITIAL_SUBSIDY - 125_000_001
    );
    assert_eq!(
        observer_store
            .ledger()
            .rewards
            .as_ref()
            .unwrap()
            .pending
            .len(),
        MATURITY as usize
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn three_nodes_relay_transfer_mine_and_recover_restarted_observer() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let a_cfg = config(dir.path(), "a", vec![]);
    let (a, a_task) = start(a_cfg).unwrap();
    let seed = address(&a).await;
    let mut b_cfg = config(dir.path(), "b", vec![seed.clone()]);
    b_cfg.mining = true;
    let (b, b_task) = start(b_cfg).unwrap();
    let c_cfg = config(dir.path(), "c", vec![seed]);
    let (c, c_task) = start(c_cfg.clone()).unwrap();
    let tx = Transaction::sign(&SigningKey::from_bytes(&[1; 32]), 42, [2; 32], 10, 1, 0);
    a.submit(serde_json::to_vec(&tx).unwrap()).await.unwrap();
    timeout(Duration::from_secs(15), async {
        loop {
            if c.account([2; 32])
                .await
                .unwrap()
                .is_some_and(|account| account.balance == 10)
            {
                break;
            }
            sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .expect("transaction did not reach miner and observer");
    b.set_mining(false).await.unwrap();
    let tip = b.status().await.unwrap().tip;
    wait_tip(&a, tip).await;
    wait_tip(&c, tip).await;
    assert_eq!(
        a.status().await.unwrap().state_root,
        c.status().await.unwrap().state_root
    );
    c.shutdown().await.unwrap();
    c_task.await.unwrap().unwrap();
    drop(c);
    let height = b.status().await.unwrap().height;
    b.set_mining(true).await.unwrap();
    timeout(Duration::from_secs(10), async {
        while b.status().await.unwrap().height < height + 35 {
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    b.set_mining(false).await.unwrap();
    let final_status = b.status().await.unwrap();
    wait_tip(&a, final_status.tip).await;
    let (c, c_task) = start(c_cfg).unwrap();
    wait_tip(&c, final_status.tip).await;
    assert_eq!(
        c.status().await.unwrap().state_root,
        final_status.state_root
    );
    assert_eq!(c.account([2; 32]).await.unwrap().unwrap().balance, 10);
    for handle in [&a, &b, &c] {
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    c_task.await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sync_longer_competing_branch_progresses_past_first_batch() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let a_cfg = config(dir.path(), "fork_a", vec![]);
    let mut b_cfg = config(dir.path(), "fork_b", vec![]);
    for (cfg, count, miner) in [(&a_cfg, 20, [4; 32]), (&b_cfg, 38, [5; 32])] {
        let mut store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
        for _ in 0..count {
            let mut block = Block::candidate(store.ledger(), miner, vec![]).unwrap();
            block.mine(100_000).unwrap();
            store.append(&block).unwrap();
        }
    }
    let (a, a_task) = start(a_cfg).unwrap();
    b_cfg.network.as_mut().unwrap().bootstrap = vec![address(&a).await];
    let (b, b_task) = start(b_cfg).unwrap();
    let best = b.status().await.unwrap();
    wait_tip(&a, best.tip).await;
    assert_eq!(a.status().await.unwrap().chainwork, 38 * 16);
    a.shutdown().await.unwrap();
    b.shutdown().await.unwrap();
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rubikcoin_reorg_replaces_conflicting_spend_and_matured_fork_rewards() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    use rubik_core::monetary::{MonetaryPolicy, INITIAL_SUBSIDY, MATURITY};
    let dir = tempfile::tempdir().unwrap();
    let key = SigningKey::from_bytes(&[21; 32]);
    let sender = key.verifying_key().to_bytes();
    let mut a_cfg = config(dir.path(), "coin_fork_a", vec![]);
    a_cfg.genesis.monetary_policy = Some(MonetaryPolicy::RubikCoinV1);
    a_cfg.genesis.allocations.clear();
    a_cfg.genesis.difficulty_bits = 1;
    let mut b_cfg = a_cfg.clone();
    b_cfg.database = dir
        .path()
        .join("coin_fork_b.redb")
        .to_string_lossy()
        .into_owned();
    let orphan = Transaction::sign(&key, a_cfg.genesis.chain_id, [22; 32], 125_000_000, 3, 0);
    let winner = Transaction::sign(&key, a_cfg.genesis.chain_id, [23; 32], 250_000_000, 7, 0);
    let expected;
    let old_tip;
    {
        let mut a = rubik_storage::ChainStore::open(&a_cfg.database, &a_cfg.genesis).unwrap();
        let mut b = rubik_storage::ChainStore::open(&b_cfg.database, &b_cfg.genesis).unwrap();
        // A common prefix provides legitimately matured funds for both conflicting spends.
        for _ in 0..101 {
            let mut block = Block::candidate(a.ledger(), sender, vec![]).unwrap();
            block.mine(1000).unwrap();
            a.append(&block).unwrap();
            b.append(&block).unwrap();
        }
        for (store, length, miner, tx) in [
            (&mut a, 110, [24; 32], &orphan),
            (&mut b, 135, [25; 32], &winner),
        ] {
            for i in 0..length {
                let mut block = Block::candidate(
                    store.ledger(),
                    miner,
                    if i == 0 { vec![tx.clone()] } else { vec![] },
                )
                .unwrap();
                block.mine(1000).unwrap();
                store.append(&block).unwrap();
            }
        }
        assert_eq!(a.ledger().state.0[&[22; 32]].balance, 125_000_000);
        assert_eq!(
            a.ledger().state.0[&[24; 32]].balance,
            10 * INITIAL_SUBSIDY + 3
        );
        old_tip = a.ledger().tip;
        expected = b.ledger().clone();
    }
    let (a, a_task) = start(a_cfg.clone()).unwrap();
    assert_eq!(a.status().await.unwrap().tip, old_tip);
    b_cfg.network.as_mut().unwrap().bootstrap = vec![address(&a).await];
    let (b, b_task) = start(b_cfg.clone()).unwrap();
    wait_tip(&a, expected.tip).await;
    wait_tip(&b, expected.tip).await;
    let status = a.status().await.unwrap();
    assert_eq!(status.height, 236);
    assert_eq!(status.chainwork, 236 * 2);
    assert_eq!(status.state_root, b.status().await.unwrap().state_root);
    assert_eq!(
        status.pending, 0,
        "conflicting orphan must not return to the mempool"
    );
    assert!(a.account([22; 32]).await.unwrap().is_none());
    assert!(a.account([24; 32]).await.unwrap().is_none());
    assert_eq!(
        a.account([23; 32]).await.unwrap().unwrap().balance,
        250_000_000
    );
    assert_eq!(a.account(sender).await.unwrap().unwrap().nonce, 1);
    for handle in [&a, &b] {
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    drop((a, b));
    for cfg in [&a_cfg, &b_cfg] {
        let store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
        assert_eq!(store.ledger(), &expected);
        assert!(store.transaction_block(&orphan.id()).is_none());
        assert!(store.transaction_block(&winner.id()).is_some());
        assert_eq!(
            store.ledger().state.0[&sender].balance,
            101 * INITIAL_SUBSIDY - 250_000_007
        );
        assert_eq!(
            store.ledger().state.0[&[25; 32]].balance,
            35 * INITIAL_SUBSIDY + 7
        );
        let rewards = store.ledger().rewards.as_ref().unwrap();
        assert_eq!(rewards.minted, 236 * INITIAL_SUBSIDY);
        assert_eq!(rewards.locked_balance(&[24; 32]), 0);
        assert_eq!(
            rewards.locked_balance(&[25; 32]),
            MATURITY * INITIAL_SUBSIDY
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn timed_rubikcoin_sync_prefers_shorter_heavier_branch_and_replays_target() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    use rubik_core::{
        monetary::{MonetaryPolicy, INITIAL_SUBSIDY, MATURITY},
        timing::TimingConfig,
    };
    let dir = tempfile::tempdir().unwrap();
    let mut slow_cfg = config(dir.path(), "timed_slow", vec![]);
    slow_cfg.genesis.allocations.clear();
    slow_cfg.genesis.monetary_policy = Some(MonetaryPolicy::RubikCoinV1);
    slow_cfg.genesis.timing = Some(TimingConfig { genesis_time: 1000 });
    slow_cfg.mining_backend = rubik_node::MiningBackend::External;
    slow_cfg.mining = true;
    let mut fast_cfg = slow_cfg.clone();
    fast_cfg.database = dir
        .path()
        .join("timed_fast.redb")
        .to_string_lossy()
        .into_owned();
    let mut branches = vec![];
    for (cfg, count, spacing, miner) in [
        (&slow_cfg, 110, 120, [31; 32]),
        (&fast_cfg, 105, 30, [32; 32]),
    ] {
        let mut store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
        for height in 1..=count {
            let mut block =
                Block::candidate_at(store.ledger(), miner, vec![], Some(1000 + height * spacing))
                    .unwrap();
            block.mine(100_000).unwrap();
            store.append(&block).unwrap();
        }
        branches.push(store.ledger().clone());
    }
    let slow = &branches[0];
    let fast = &branches[1];
    assert_eq!(slow.chainwork, 60 * 16 + 50 * 8);
    assert_eq!(fast.chainwork, 60 * 16 + 45 * 32);
    assert!(fast.height < slow.height && fast.chainwork > slow.chainwork);
    let (a, a_task) = start(slow_cfg.clone()).unwrap();
    assert_eq!(a.status().await.unwrap().height, 110);
    assert_eq!(
        a.account([31; 32]).await.unwrap().unwrap().balance,
        10 * INITIAL_SUBSIDY
    );
    // Hold a valid solution on the old tip before the peer supplies its heavier fork.
    // This covers P2P-driven lease invalidation, not direct Handle::import calls.
    let token = "e".repeat(64); // Public test-only operator capability.
    let server = rubik_node::api::start_with_control(
        a.clone(),
        rubik_node::api::ApiConfig {
            listen: "127.0.0.1:0".parse().unwrap(),
            allowed_origins: vec![],
        },
        &slow_cfg.genesis,
        Some(token.clone()),
    )
    .await
    .unwrap();
    let base = format!("http://{}/v1/mining", server.address);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap();
    let issue = || {
        client
            .post(format!("{base}/jobs"))
            .bearer_auth(&token)
            .json(&serde_json::json!({}))
    };
    let lease_started = std::time::Instant::now();
    let old: serde_json::Value = issue()
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(old["parent"], hex::encode(slow.tip));
    assert_eq!(old["target"], hex::encode(slow.target().unwrap()));
    let mut bytes = hex::decode(old["header_hex"].as_str().unwrap()).unwrap();
    let offset = old["nonce_offset"].as_u64().unwrap() as usize;
    let nonce_start: u64 = old["nonce_start"].as_str().unwrap().parse().unwrap();
    let nonce_end: u64 = old["nonce_end"].as_str().unwrap().parse().unwrap();
    let nonce = (nonce_start..=nonce_end)
        .find(|nonce| {
            bytes[offset..offset + 8].copy_from_slice(&nonce.to_le_bytes());
            rubik_core::crypto::hash(&[&bytes]) <= slow.target().unwrap()
        })
        .expect("old job must have a valid PoW solution in its assigned range");
    fast_cfg.network.as_mut().unwrap().bootstrap = vec![address(&a).await];
    let (b, b_task) = start(fast_cfg.clone()).unwrap();
    wait_tip(&a, fast.tip).await;
    wait_tip(&b, fast.tip).await;
    assert_eq!(
        client
            .get(format!("{base}/jobs/{}", old["job_id"].as_str().unwrap()))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap()
            .status(),
        409
    );
    assert_eq!(
        client
            .post(format!("{base}/solutions"))
            .bearer_auth(&token)
            .json(&serde_json::json!({"job_id":old["job_id"],"nonce":nonce.to_string()}))
            .send()
            .await
            .unwrap()
            .status(),
        409
    );
    // Do not let natural expiry masquerade as successful reorganization handling.
    let lease_ms: u64 = old["expires_in_ms"].as_str().unwrap().parse().unwrap();
    assert!(
        lease_started.elapsed() < Duration::from_millis(lease_ms),
        "P2P reorg check exceeded the old lease deadline; invalidation is unproven"
    );
    let fresh: serde_json::Value = issue()
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(fresh["height"], "106");
    assert_eq!(fresh["parent"], hex::encode(fast.tip));
    assert_eq!(fresh["target"], hex::encode(fast.target().unwrap()));
    assert_ne!(fresh["job_id"], old["job_id"]);
    assert_ne!(fresh["target"], old["target"]);
    for handle in [&a, &b] {
        let status = handle.status().await.unwrap();
        assert_eq!(status.height, 105);
        assert_eq!(status.chainwork, fast.chainwork);
        assert_eq!(status.next_work, 32);
        assert_eq!(status.next_target, fast.target().unwrap());
        assert_eq!(status.last_timestamp, Some(4150));
        assert!(handle.account([31; 32]).await.unwrap().is_none());
        assert_eq!(
            handle.account([32; 32]).await.unwrap().unwrap().balance,
            5 * INITIAL_SUBSIDY
        );
    }
    server.shutdown().await.unwrap();
    for handle in [&a, &b] {
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    drop((a, b));
    for cfg in [&slow_cfg, &fast_cfg] {
        let store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
        assert_eq!(store.ledger(), fast);
        let rewards = store.ledger().rewards.as_ref().unwrap();
        assert_eq!(rewards.minted, 105 * INITIAL_SUBSIDY);
        assert_eq!(rewards.locked_balance(&[31; 32]), 0);
        assert_eq!(
            rewards.locked_balance(&[32; 32]),
            MATURITY * INITIAL_SUBSIDY
        );
    }
    // Actor startup must restore the winning branch's target, not the initial bits.
    let (restarted, task) = start(slow_cfg).unwrap();
    let status = restarted.status().await.unwrap();
    assert_eq!(status.tip, fast.tip);
    assert_eq!(status.next_target, fast.target().unwrap());
    assert_eq!(status.next_work, 32);
    restarted.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn future_peer_blocks_wait_for_admission_then_sync_across_retarget() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    use rubik_core::{
        monetary::{MonetaryPolicy, INITIAL_SUBSIDY},
        timing::TimingConfig,
    };
    fn now() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs()
    }
    let dir = tempfile::tempdir().unwrap();
    let base_time = now();
    let future_time = base_time + 135;
    let mut source_cfg = config(dir.path(), "future_source", vec![]);
    source_cfg.genesis.allocations.clear();
    source_cfg.genesis.monetary_policy = Some(MonetaryPolicy::RubikCoinV1);
    source_cfg.genesis.timing = Some(TimingConfig {
        genesis_time: base_time - 3600,
    });
    let mut observer_cfg = source_cfg.clone();
    observer_cfg.database = dir
        .path()
        .join("future_observer.redb")
        .to_string_lossy()
        .into_owned();
    let expected;
    let admissible;
    {
        // Replay validates protocol history without a wall-clock gate. This fixture
        // represents a peer ahead of the observer; it does not change the host clock.
        let mut store =
            rubik_storage::ChainStore::open(&source_cfg.database, &source_cfg.genesis).unwrap();
        for height in 1..=61 {
            let timestamp = if height < 60 {
                base_time - 3600 + height * 60
            } else {
                future_time + height - 60
            };
            let mut block =
                Block::candidate_at(store.ledger(), [51; 32], vec![], Some(timestamp)).unwrap();
            block.mine(100_000).unwrap();
            store.append(&block).unwrap();
        }
        let prefix = store.block(59).unwrap().unwrap();
        admissible = store.state_at(&prefix.id()).unwrap().clone();
        expected = store.ledger().clone();
    }
    let (source, source_task) = start(source_cfg.clone()).unwrap();
    observer_cfg.network.as_mut().unwrap().bootstrap = vec![address(&source).await];
    let (observer, observer_task) = start(observer_cfg.clone()).unwrap();
    timeout(Duration::from_secs(10), async {
        loop {
            let status = observer.status().await.unwrap();
            if status.rejected_messages > 0 {
                assert_eq!(status.tip, admissible.tip);
                assert_eq!(status.height, 59);
                assert_eq!(status.chainwork, 59 * 16);
                assert_eq!(status.next_work, 16);
                assert_eq!(status.next_target, admissible.target().unwrap());
                assert_eq!(status.state_root, admissible.state_root());
                break;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("observer did not reject the future peer batch");
    // Fail if setup was too slow: acceptance after the cutoff would not exercise
    // future rejection. Check after each status read to avoid a boundary race.
    assert!(
        now() + 120 < future_time,
        "fixture missed the future admission window"
    );
    timeout(Duration::from_secs(20), async {
        loop {
            let status = observer.status().await.unwrap();
            if now() + 120 >= future_time {
                break;
            }
            assert_eq!(
                status.tip, admissible.tip,
                "future block accepted before its cutoff"
            );
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("wall clock did not reach the admission cutoff");
    // A rejected response temporarily disconnects/bans the peer. Bootstrap retries
    // must eventually recover without restarting either actor or resubmitting blocks.
    timeout(Duration::from_secs(50), async {
        while observer.status().await.unwrap().tip != expected.tip {
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("observer failed to retry the now-admissible peer history");
    let final_status = observer.status().await.unwrap();
    let quantum = ((1u128 << 60) * 3735 / 3600) as u64;
    let mut target = [255; 32];
    target[..8].copy_from_slice(&(quantum - 1).to_be_bytes());
    assert_eq!(final_status.height, 61);
    assert_eq!(
        final_status.chainwork,
        60 * 16 + (1u128 << 64) / u128::from(quantum)
    );
    assert_eq!(final_status.next_target, target);
    assert_eq!(final_status.last_timestamp, Some(future_time + 1));
    assert_eq!(final_status.state_root, expected.state_root());
    assert_eq!(final_status.peers, 1);
    for handle in [&source, &observer] {
        handle.shutdown().await.unwrap();
    }
    source_task.await.unwrap().unwrap();
    observer_task.await.unwrap().unwrap();
    drop((source, observer));
    for mut cfg in [source_cfg, observer_cfg] {
        {
            let store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
            assert_eq!(store.ledger(), &expected);
            let rewards = store.ledger().rewards.as_ref().unwrap();
            assert_eq!(rewards.minted, 61 * INITIAL_SUBSIDY);
            assert_eq!(rewards.locked_balance(&[51; 32]), rewards.minted);
        }
        cfg.network = None;
        let (restarted, task) = start(cfg).unwrap();
        let status = restarted.status().await.unwrap();
        assert_eq!(status.tip, expected.tip);
        assert_eq!(status.chainwork, final_status.chainwork);
        assert_eq!(status.next_target, target);
        assert_eq!(status.last_timestamp, Some(future_time + 1));
        restarted.shutdown().await.unwrap();
        task.await.unwrap().unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn incompatible_genesis_is_disconnected_without_importing_history() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let (a, a_task) = start(config(dir.path(), "good", vec![])).unwrap();
    let mut bad = config(dir.path(), "bad", vec![address(&a).await]);
    bad.genesis.chain_id = 43;
    let (b, b_task) = start(bad).unwrap();
    timeout(Duration::from_secs(10), async {
        loop {
            if a.status().await.unwrap().rejected_messages > 0
                || b.status().await.unwrap().rejected_messages > 0
            {
                break;
            }
            sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(a.status().await.unwrap().height, 0);
    assert_eq!(b.status().await.unwrap().height, 0);
    a.shutdown().await.unwrap();
    b.shutdown().await.unwrap();
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_live_miners_and_observer_converge_after_mining_is_paused() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let mut cfg_a = config(dir.path(), "miner_a", vec![]);
    cfg_a.mining = true;
    cfg_a.miner = [4; 32];
    let (a, a_task) = start(cfg_a).unwrap();
    let seed = address(&a).await;
    let mut cfg_b = config(dir.path(), "miner_b", vec![seed.clone()]);
    cfg_b.mining = true;
    cfg_b.miner = [5; 32];
    let (b, b_task) = start(cfg_b).unwrap();
    let (c, c_task) = start(config(dir.path(), "observer", vec![seed])).unwrap();
    timeout(Duration::from_secs(10), async {
        while a.status().await.unwrap().height < 8 || b.status().await.unwrap().height < 8 {
            sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .unwrap();
    a.set_mining(false).await.unwrap();
    b.set_mining(false).await.unwrap();
    timeout(Duration::from_secs(15), async {
        loop {
            let sa = a.status().await.unwrap();
            let sb = b.status().await.unwrap();
            let sc = c.status().await.unwrap();
            if sa.tip == sb.tip && sb.tip == sc.tip {
                assert_eq!(sa.state_root, sb.state_root);
                assert_eq!(sb.state_root, sc.state_root);
                break;
            }
            sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .expect("miners did not converge");
    for handle in [&a, &b, &c] {
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    c_task.await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn live_partition_reconnects_miners_and_rolls_back_conflicting_spend() {
    partition_with_conflicting_spend(false).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn timed_partition_crosses_retarget_and_recovers_during_live_mining() {
    partition_with_conflicting_spend(true).await;
}

async fn partition_with_conflicting_spend(timed: bool) {
    let _scenario = NETWORK_SCENARIO.lock().await;
    use rubik_core::monetary::{MonetaryPolicy, INITIAL_SUBSIDY, MATURITY};
    let dir = tempfile::tempdir().unwrap();
    let key = SigningKey::from_bytes(&[41; 32]);
    let sender = key.verifying_key().to_bytes();
    let mut cfg_a = config(dir.path(), "partition_a", vec![]);
    cfg_a.genesis.monetary_policy = Some(MonetaryPolicy::RubikCoinV1);
    cfg_a.genesis.allocations.clear();
    cfg_a.genesis.difficulty_bits = 1;
    cfg_a.miner = sender;
    cfg_a.tick_ms = 60;
    cfg_a.hashes_per_tick = 256;
    if timed {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        cfg_a.genesis.difficulty_bits = 4;
        cfg_a.genesis.timing = Some(rubik_core::timing::TimingConfig {
            genesis_time: now - 125,
        });
        // Seed only the common history. Both isolated forks below are mined live.
        let mut store = rubik_storage::ChainStore::open(&cfg_a.database, &cfg_a.genesis).unwrap();
        for height in 1..=119 {
            let mut block =
                Block::candidate_at(store.ledger(), sender, vec![], Some(now - 125 + height))
                    .unwrap();
            block.mine(100_000).unwrap();
            store.append(&block).unwrap();
        }
    }
    let (a, a_task) = start(cfg_a.clone()).unwrap();
    let link = partition::Link::new(address(&a).await).await;
    let mut cfg_b = cfg_a.clone();
    cfg_b.database = dir
        .path()
        .join("partition_b.redb")
        .to_string_lossy()
        .into_owned();
    cfg_b.miner = [42; 32];
    cfg_b.tick_ms = 30;
    cfg_b.network.as_mut().unwrap().bootstrap = vec![link.address.clone()];
    let (b, b_task) = start(cfg_b.clone()).unwrap();

    if !timed {
        // Fixed-difficulty variant also mines the common prefix live.
        a.set_mining(true).await.unwrap();
        timeout(Duration::from_secs(20), async {
            while a.status().await.unwrap().height <= MATURITY {
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("common-prefix mining stalled");
        a.set_mining(false).await.unwrap();
    }
    let common = a.status().await.unwrap();
    if timed {
        assert_eq!(common.height, 119);
        assert_eq!(common.chainwork, 60 * 16 + 59 * 64);
        assert_eq!(common.next_work, 64);
    }
    wait_tip(&b, common.tip).await;
    assert_eq!(a.status().await.unwrap().peers, 1);
    assert_eq!(b.status().await.unwrap().peers, 1);

    link.set_connected(false).await;
    timeout(Duration::from_secs(10), async {
        while a.status().await.unwrap().peers != 0 || b.status().await.unwrap().peers != 0 {
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("TCP partition did not disconnect peers");
    let spend_a = Transaction::sign(&key, cfg_a.genesis.chain_id, [43; 32], 125_000_000, 3, 0);
    let spend_b = Transaction::sign(&key, cfg_a.genesis.chain_id, [44; 32], 250_000_000, 7, 0);
    a.submit(serde_json::to_vec(&spend_a).unwrap())
        .await
        .unwrap();
    b.submit(serde_json::to_vec(&spend_b).unwrap())
        .await
        .unwrap();
    a.set_mining(true).await.unwrap();
    b.set_mining(true).await.unwrap();
    timeout(Duration::from_secs(20), async {
        loop {
            let sa = a.status().await.unwrap();
            let sb = b.status().await.unwrap();
            assert_eq!(sa.peers, 0);
            assert_eq!(sb.peers, 0);
            let ready = if timed {
                sa.height >= common.height + 3 && sb.height >= common.height + 3
            } else {
                sa.height >= common.height + 20 && sb.height >= sa.height + 20
            };
            if ready {
                break;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("isolated miners did not build distinct branches");
    if timed {
        // Timestamp pacing gives both miners roughly the same rate. Establish a
        // deterministic work lead, then resume A before restoring the connection.
        a.set_mining(false).await.unwrap();
        let height = a.status().await.unwrap().height;
        timeout(Duration::from_secs(15), async {
            while b.status().await.unwrap().height < height + 3 {
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("timed miner failed to establish a work lead");
    }
    let isolated_a = a.status().await.unwrap();
    let isolated_b = b.status().await.unwrap();
    if timed {
        for status in [&isolated_a, &isolated_b] {
            assert!(status.height > 120 && status.height < 180);
            assert_eq!(status.next_work, 256);
            assert_eq!(
                status.chainwork,
                60 * 16 + 60 * 64 + u128::from(status.height - 120) * 256
            );
        }
        assert!(isolated_b.chainwork > isolated_a.chainwork);
        a.set_mining(true).await.unwrap();
    }
    assert_ne!(isolated_a.tip, isolated_b.tip);
    assert_eq!(
        a.account([43; 32]).await.unwrap().unwrap().balance,
        125_000_000
    );
    assert_eq!(
        b.account([44; 32]).await.unwrap().unwrap().balance,
        250_000_000
    );
    assert!(a.account([44; 32]).await.unwrap().is_none());
    assert!(b.account([43; 32]).await.unwrap().is_none());

    // Build the split quickly, then bound production during recovery. At 1-bit
    // difficulty, 30/60ms timers can produce blocks faster than a debug Windows
    // node durably imports the competing fork. Keep both miners enabled and
    // require further live progress below; sustained throughput is a separate test.
    if !timed {
        let token = "a".repeat(64); // Public test-only capability.
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap();
        for handle in [&a, &b] {
            let server = rubik_node::api::start_with_control(
                handle.clone(),
                rubik_node::api::ApiConfig {
                    listen: "127.0.0.1:0".parse().unwrap(),
                    allowed_origins: vec![],
                },
                &cfg_a.genesis,
                Some(token.clone()),
            )
            .await
            .unwrap();
            let state: serde_json::Value = client
                .post(format!("http://{}/v1/mining", server.address))
                .bearer_auth(&token)
                .json(&serde_json::json!({"tick_ms": 1000}))
                .send()
                .await
                .unwrap()
                .error_for_status()
                .unwrap()
                .json()
                .await
                .unwrap();
            assert_eq!(state["enabled"], true);
            assert_eq!(state["tick_ms"], 1000);
            server.shutdown().await.unwrap();
        }
    }

    // Restore only the transport; both miners are enabled and neither actor restarts.
    // B leads now, but timer frequency does not reserve its victory: CPU/disk
    // scheduling and importing the competing fork can let A overtake it. Require
    // agreement on exactly one spend, then audit the actual settled winner.
    link.set_connected(true).await;
    let mut last_observation = None;
    let reconnected = timeout(Duration::from_secs(45), async {
        loop {
            let sa = a.status().await.unwrap();
            let sb = b.status().await.unwrap();
            let recipients_a = (
                a.account([43; 32]).await.unwrap().map(|v| v.balance),
                a.account([44; 32]).await.unwrap().map(|v| v.balance),
            );
            let recipients_b = (
                b.account([43; 32]).await.unwrap().map(|v| v.balance),
                b.account([44; 32]).await.unwrap().map(|v| v.balance),
            );
            let ready = sa.peers == 1
                && sb.peers == 1
                && sa.height > isolated_a.height
                && sb.height > isolated_b.height
                && recipients_a == recipients_b
                && matches!(
                    recipients_a,
                    (Some(125_000_000), None) | (None, Some(250_000_000))
                );
            last_observation = Some((sa, sb, recipients_a, recipients_b));
            if ready {
                break;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await;
    assert!(
        reconnected.is_ok(),
        "live miners did not reconnect and agree on one spend; \
         isolated A={isolated_a:?}, B={isolated_b:?}; last={last_observation:?}"
    );
    a.set_mining(false).await.unwrap();
    b.set_mining(false).await.unwrap();
    timeout(Duration::from_secs(15), async {
        while a.status().await.unwrap().tip != b.status().await.unwrap().tip {
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("paused miners did not settle on the same tip");
    let final_status = a.status().await.unwrap();
    let (winner, orphan) = if a.account([43; 32]).await.unwrap().is_some() {
        (&spend_a, &spend_b)
    } else {
        (&spend_b, &spend_a)
    };
    for handle in [&a, &b] {
        let status = handle.status().await.unwrap();
        assert_eq!(status.tip, final_status.tip);
        assert_eq!(status.state_root, final_status.state_root);
        assert_eq!(status.chainwork, final_status.chainwork);
        if !timed {
            assert_eq!(status.chainwork, u128::from(final_status.height) * 2);
        }
        assert!(status.chainwork >= isolated_a.chainwork.max(isolated_b.chainwork));
        assert_eq!(status.next_target, final_status.next_target);
        assert_eq!(status.last_timestamp, final_status.last_timestamp);
        assert_eq!(status.pending, 0, "conflicting orphan must not be requeued");
        assert!(handle.account(orphan.recipient).await.unwrap().is_none());
        assert_eq!(
            handle
                .account(winner.recipient)
                .await
                .unwrap()
                .unwrap()
                .balance,
            winner.amount
        );
        assert_eq!(handle.account(sender).await.unwrap().unwrap().nonce, 1);
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    drop((a, b, link));

    let store_a = rubik_storage::ChainStore::open(&cfg_a.database, &cfg_a.genesis).unwrap();
    let store_b = rubik_storage::ChainStore::open(&cfg_b.database, &cfg_b.genesis).unwrap();
    assert_eq!(store_a.ledger(), store_b.ledger());
    for store in [&store_a, &store_b] {
        assert_eq!(store.ledger().tip, final_status.tip);
        assert!(store.transaction_block(&orphan.id()).is_none());
        assert!(store.transaction_block(&winner.id()).is_some());
        let rewards = store.ledger().rewards.as_ref().unwrap();
        assert_eq!(rewards.minted, final_status.height * INITIAL_SUBSIDY);
        let available: u64 = store
            .ledger()
            .state
            .0
            .values()
            .map(|account| account.balance)
            .sum();
        let locked: u64 = rewards.pending.values().map(|(_, amount)| amount).sum();
        assert_eq!(available + locked, rewards.minted);
        assert_eq!(rewards.pending.len(), MATURITY as usize);
        if timed {
            // Independent fixture arithmetic: 4-bit work, then two clamped 4x
            // retargets. The boundary block itself still uses the parent's target.
            assert!(
                final_status.height < 180,
                "scenario exceeded the tested epoch"
            );
            let mut work = 0u128;
            let mut parent = cfg_a.genesis.ledger().unwrap().tip;
            let mut timestamp = cfg_a.genesis.timing.as_ref().unwrap().genesis_time;
            for height in 1..=final_status.height {
                let block = store.block(height).unwrap().unwrap();
                let quantum = match height {
                    1..=60 => 1u64 << 60,
                    61..=120 => 1u64 << 58,
                    _ => 1u64 << 56,
                };
                let mut target = [255; 32];
                target[..8].copy_from_slice(&(quantum - 1).to_be_bytes());
                assert_eq!(block.header.parent, parent);
                assert_eq!(block.header.target, target);
                assert!(block.id() <= target);
                assert!(block.header.timestamp.unwrap() > timestamp);
                if height == 120 {
                    let epoch_start = store.block(60).unwrap().unwrap().header.timestamp.unwrap();
                    assert!(block.header.timestamp.unwrap() - epoch_start < 900);
                }
                parent = block.id();
                timestamp = block.header.timestamp.unwrap();
                work += (1u128 << 64) / u128::from(quantum);
            }
            assert_eq!(work, final_status.chainwork);
            assert_eq!(parent, final_status.tip);
            assert_eq!(Some(timestamp), final_status.last_timestamp);
            assert_eq!(final_status.next_work, 256);
            let mut next_target = [255; 32];
            next_target[..8].copy_from_slice(&((1u64 << 56) - 1).to_be_bytes());
            assert_eq!(final_status.next_target, next_target);
        }
    }
    drop((store_a, store_b));
    for mut cfg in [cfg_a, cfg_b] {
        cfg.network = None;
        let (restarted, task) = start(cfg).unwrap();
        let status = restarted.status().await.unwrap();
        assert_eq!(status.tip, final_status.tip);
        assert_eq!(status.state_root, final_status.state_root);
        assert_eq!(status.chainwork, final_status.chainwork);
        assert_eq!(status.next_target, final_status.next_target);
        assert_eq!(status.last_timestamp, final_status.last_timestamp);
        restarted.shutdown().await.unwrap();
        task.await.unwrap().unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn occupied_listen_port_fails_instead_of_running_silently_offline() {
    let _scenario = NETWORK_SCENARIO.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let mut cfg = config(dir.path(), "occupied", vec![]);
    cfg.network.as_mut().unwrap().listen =
        format!("/ip4/127.0.0.1/tcp/{}", socket.local_addr().unwrap().port());
    if let Ok((_handle, task)) = start(cfg) {
        assert!(timeout(Duration::from_secs(5), task)
            .await
            .expect("listener failure not propagated")
            .unwrap()
            .is_err());
    }
}
