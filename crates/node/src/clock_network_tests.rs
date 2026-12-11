//! Live TCP/Noise actors with independently steered, test-only wall clocks.
use super::*;
use rubik_core::{
    monetary::{MonetaryPolicy, INITIAL_SUBSIDY},
    timing::TimingConfig,
};
use tokio::time::{sleep, timeout};

#[path = "../tests/support/partition.rs"]
mod partition;

#[path = "partition_transfer_tests.rs"]
mod transfers;

fn config(dir: &std::path::Path, name: &str, miner: Address) -> Config {
    Config {
        api: None,
        database: dir
            .join(format!("{name}.redb"))
            .to_string_lossy()
            .into_owned(),
        genesis: Genesis {
            timing: Some(TimingConfig { genesis_time: 1000 }),
            monetary_policy: Some(MonetaryPolicy::RubikCoinV1),
            chain_id: 95,
            difficulty_bits: 4,
            allocations: vec![],
        },
        miner,
        mining: true,
        mining_backend: MiningBackend::Cpu,
        tick_ms: 10,
        hashes_per_tick: 4096,
        pool_entries: 10,
        pool_bytes: 10000,
        queue_capacity: 16,
        stop_after_blocks: None,
        run_for_ms: None,
        network: Some(network::NetworkConfig {
            identity_file: None,
            listen: "/ip4/127.0.0.1/tcp/0".into(),
            bootstrap: vec![],
            mdns: false,
            sync_ms: 100,
            max_peers: 2,
        }),
    }
}

async fn wait_for(handle: &Handle, label: &str, ready: impl Fn(&Status) -> bool) -> Status {
    timeout(Duration::from_secs(45), async {
        loop {
            let status = handle.status().await.unwrap();
            if ready(&status) {
                return status;
            }
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out: {label}"))
}

async fn mining(handle: &Handle) -> serde_json::Value {
    handle.request(Command::MiningStatus).await.unwrap()
}

async fn assert_waiting(handle: &Handle, tip: Hash) {
    let before = mining(handle).await;
    assert_eq!(before["enabled"], true);
    sleep(Duration::from_millis(300)).await;
    assert_eq!(handle.status().await.unwrap().tip, tip);
    let after = mining(handle).await;
    assert_eq!(
        after["telemetry"]["attempts"],
        before["telemetry"]["attempts"]
    );
    assert_eq!(
        after["telemetry"]["blocks_found"],
        before["telemetry"]["blocks_found"]
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn independent_clock_jumps_recover_live_peers_without_restart() {
    let dir = tempfile::tempdir().unwrap();
    let a_cfg = config(dir.path(), "ahead", [61; 32]);
    let mut b_cfg = config(dir.path(), "behind", [62; 32]);
    // Build an independent expected ledger; neither actor imports these fixtures.
    let mut expected = a_cfg.genesis.ledger().unwrap();
    let genesis_tip = expected.tip;
    let mut blocks = Vec::new();
    for (timestamp, miner) in [
        (2000, a_cfg.miner),
        (2001, b_cfg.miner),
        (2002, a_cfg.miner),
        (2003, b_cfg.miner),
    ] {
        let mut block = Block::candidate_at(&expected, miner, vec![], Some(timestamp)).unwrap();
        block.mine(100_000).unwrap();
        expected.apply(&block).unwrap();
        blocks.push(block);
    }

    let a_clock = clock::Clock::default();
    let b_clock = clock::Clock::default();
    a_clock.set([2000]);
    b_clock.set([1000]);
    let (a, a_task) = start_with_clock(a_cfg.clone(), a_clock.clone()).unwrap();
    let listening = wait_for(&a, "source listener", |s| !s.listen_addresses.is_empty()).await;
    b_cfg.network.as_mut().unwrap().bootstrap = vec![listening.listen_addresses[0].clone()];
    let (b, b_task) = start_with_clock(b_cfg.clone(), b_clock.clone()).unwrap();
    wait_for(&a, "first mined block", |s| s.tip == blocks[0].id()).await;
    let rejected = wait_for(&b, "future block rejection", |s| s.rejected_messages > 0).await;
    assert_eq!(rejected.tip, genesis_tip);
    assert_eq!(rejected.height, 0);
    let absent = b
        .request(|reply| Command::Query(api::Read::BlockHash(blocks[0].id()), reply))
        .await
        .unwrap();
    assert!(
        absent.is_null(),
        "rejected future block must not enter storage"
    );
    assert_eq!(mining(&b).await["telemetry"]["attempts"], "0");
    assert_waiting(&b, genesis_tip).await;

    // Catch up at exactly +120 after the normal monotonic peer ban expires.
    // No actor restart, explicit import, manual dial or host-clock adjustment.
    // Pause B before advancing: otherwise it would mine a competing block while
    // waiting for the ban, turning this admission test into a fork-choice test.
    b.set_mining(false).await.unwrap();
    b_clock.set([1880]);
    let caught_up = wait_for(&b, "automatic retry at future boundary", |s| {
        s.tip == blocks[0].id()
    })
    .await;
    assert_eq!(caught_up.last_timestamp, Some(2000));
    b.set_mining(true).await.unwrap();
    assert_waiting(&b, blocks[0].id()).await;
    assert_eq!(mining(&b).await["telemetry"]["attempts"], "0");

    b_clock.set([2001]);
    wait_for(&b, "behind node resumes mining", |s| {
        s.tip == blocks[1].id()
    })
    .await;
    wait_for(&a, "source receives second block", |s| {
        s.tip == blocks[1].id()
    })
    .await;
    // B rolls back below its parent but can still admit A's next block (+120).
    b_clock.set([1882]);
    assert_waiting(&b, blocks[1].id()).await;
    a_clock.set([2002]);
    wait_for(&a, "source resumes mining", |s| s.tip == blocks[2].id()).await;
    wait_for(&b, "sync during rollback", |s| s.tip == blocks[2].id()).await;
    assert_waiting(&b, blocks[2].id()).await;

    // Reverse roles: A is now behind; B recovers and mines the fourth block.
    a_clock.set([1883]);
    assert_waiting(&a, blocks[2].id()).await;
    b_clock.set([2003]);
    wait_for(&b, "second recovery", |s| s.tip == expected.tip).await;
    let final_a = wait_for(&a, "reverse sync during rollback", |s| {
        s.tip == expected.tip
    })
    .await;
    assert_eq!(final_a.rejected_messages, 0);
    assert_eq!(
        b.status().await.unwrap().rejected_messages,
        caught_up.rejected_messages
    );
    for handle in [&a, &b] {
        assert_waiting(handle, expected.tip).await;
        let status = handle.status().await.unwrap();
        assert_eq!(status.height, 4);
        assert_eq!(status.chainwork, 64);
        assert_eq!(status.state_root, expected.state_root());
        assert_eq!(status.last_timestamp, Some(2003));
        assert_eq!(mining(handle).await["telemetry"]["blocks_found"], "2");
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();

    for mut cfg in [a_cfg, b_cfg] {
        {
            let store = ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
            assert_eq!(store.ledger(), &expected);
            let rewards = store.ledger().rewards.as_ref().unwrap();
            assert_eq!(rewards.minted, 4 * INITIAL_SUBSIDY);
            assert_eq!(rewards.locked_balance(&[61; 32]), 2 * INITIAL_SUBSIDY);
            assert_eq!(rewards.locked_balance(&[62; 32]), 2 * INITIAL_SUBSIDY);
            assert!(store
                .ledger()
                .state
                .0
                .values()
                .all(|account| account.balance == 0));
        }
        cfg.network = None;
        let restarted_clock = clock::Clock::default();
        restarted_clock.set([500]); // Replay must not depend on wall-clock admission.
        let (handle, task) = start_with_clock(cfg, restarted_clock).unwrap();
        let status = handle.status().await.unwrap();
        assert_eq!(status.tip, expected.tip);
        assert_eq!(status.state_root, expected.state_root());
        assert_eq!(status.chainwork, 64);
        assert_waiting(&handle, expected.tip).await;
        assert_eq!(mining(&handle).await["telemetry"]["attempts"], "0");
        handle.shutdown().await.unwrap();
        task.await.unwrap().unwrap();
    }
}

fn target(quantum: u64) -> Hash {
    let mut bytes = [255; 32];
    bytes[..8].copy_from_slice(&(quantum - 1).to_be_bytes());
    bytes
}

fn extend(ledger: &mut rubik_core::Ledger, miner: Address, time: u64) -> Block {
    let mut block = Block::candidate_at(ledger, miner, vec![], Some(time)).unwrap();
    block.mine(100_000).unwrap();
    ledger.apply(&block).unwrap();
    block
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn partition_clock_rollbacks_and_opposite_retargets_choose_shorter_heavier_fork() {
    let dir = tempfile::tempdir().unwrap();
    let a_cfg = config(dir.path(), "harder", [71; 32]);
    let mut b_cfg = config(dir.path(), "easier", [72; 32]);
    b_cfg.mining = false; // Receive the prepared common prefix before mining.
    let common_miner = [73; 32];
    let mut common = a_cfg.genesis.ledger().unwrap();
    {
        // Only the common prefix is prepared. Both competing forks are mined live.
        let mut store = ChainStore::open(&a_cfg.database, &a_cfg.genesis).unwrap();
        for height in 1..=59 {
            let block = extend(&mut common, common_miner, 1000 + height * 60);
            store.append(&block).unwrap();
        }
    }
    let a_clock = clock::Clock::default();
    let b_clock = clock::Clock::default();
    a_clock.set([4540]);
    b_clock.set([4540]);
    let (a, a_task) = start_with_clock(a_cfg.clone(), a_clock.clone()).unwrap();
    let listening = wait_for(&a, "source listener", |s| !s.listen_addresses.is_empty()).await;
    let link = partition::Link::new(listening.listen_addresses[0].clone()).await;
    b_cfg.network.as_mut().unwrap().bootstrap = vec![link.address.clone()];
    let (b, b_task) = start_with_clock(b_cfg.clone(), b_clock.clone()).unwrap();
    wait_for(&b, "common prefix sync", |s| s.tip == common.tip).await;
    b.set_mining(true).await.unwrap();
    wait_for(&a, "initial connection", |s| s.peers == 1).await;
    assert_waiting(&a, common.tip).await;
    assert_waiting(&b, common.tip).await;

    link.set_connected(false).await;
    wait_for(&a, "source disconnected", |s| s.peers == 0).await;
    wait_for(&b, "observer disconnected", |s| s.peers == 0).await;
    // Roll back both clocks during the partition, then recover across height 60.
    a_clock.set([4400]);
    b_clock.set([4300]);
    assert_waiting(&a, common.tip).await;
    assert_waiting(&b, common.tip).await;

    let mut hard = common.clone();
    let mut easy = common.clone();
    let hard_quantum = ((1u128 << 60) * 3599 / 3600) as u64;
    let easy_quantum = ((1u128 << 60) * 3601 / 3600) as u64;
    assert!(hard_quantum < 1u64 << 60);
    assert!(easy_quantum > 1u64 << 60);
    assert_eq!((1u128 << 64) / u128::from(hard_quantum), 16);
    assert_eq!((1u128 << 64) / u128::from(easy_quantum), 15);
    // A: height 76, work 1216. B: height 77, work 1215. Height must lose to work.
    for step in 0..18 {
        if step < 17 {
            let block = extend(&mut hard, a_cfg.miner, 4599 + step);
            assert_eq!(
                block.header.target,
                target(if step == 0 { 1 << 60 } else { hard_quantum })
            );
            a_clock.set([4599 + step]);
            let status = wait_for(&a, "harder branch mining", |s| s.tip == hard.tip).await;
            assert_eq!(status.peers, 0);
            assert_eq!(status.next_target, target(hard_quantum));
            assert_eq!(status.next_work, 16);
            assert_eq!(status.chainwork, 60 * 16 + u128::from(step) * 16);
        }
        let block = extend(&mut easy, b_cfg.miner, 4601 + step);
        assert_eq!(
            block.header.target,
            target(if step == 0 { 1 << 60 } else { easy_quantum })
        );
        b_clock.set([4601 + step]);
        let status = wait_for(&b, "easier branch mining", |s| s.tip == easy.tip).await;
        assert_eq!(status.peers, 0);
        assert_eq!(status.next_target, target(easy_quantum));
        assert_eq!(status.next_work, 15);
        assert_eq!(status.chainwork, 60 * 16 + u128::from(step) * 15);
    }
    assert_eq!((hard.height, hard.chainwork), (76, 1216));
    assert_eq!((easy.height, easy.chainwork), (77, 1215));
    // Keep mining enabled on both. Clocks below each parent prevent extra blocks
    // while still admitting the other branch within the normal future limit.
    a_clock.set([4598]);
    b_clock.set([4600]);
    assert_waiting(&a, hard.tip).await;
    assert_waiting(&b, easy.tip).await;
    link.set_connected(true).await;
    let reorganized = wait_for(&b, "shorter/heavier recovery after partition", |s| {
        s.tip == hard.tip
    })
    .await;
    assert_eq!(reorganized.height, 76);
    assert_eq!(reorganized.chainwork, 1216);
    assert_eq!(reorganized.next_work, 16);
    assert_eq!(reorganized.next_target, target(hard_quantum));
    assert_eq!(reorganized.state_root, hard.state_root());
    wait_for(&a, "source reconnected", |s| s.peers == 1).await;
    assert_waiting(&a, hard.tip).await;
    assert_waiting(&b, hard.tip).await;
    // The former losing miner recovers using the winning parent's target, even
    // though its new block timestamp is lower than its own orphan tip (4618).
    let mut expected = hard;
    extend(&mut expected, b_cfg.miner, 4616);
    b_clock.set([4616]);
    wait_for(&b, "mining resumes on winning target", |s| {
        s.tip == expected.tip
    })
    .await;
    wait_for(&a, "new canonical block propagated", |s| {
        s.tip == expected.tip
    })
    .await;
    for (handle, found) in [(&a, "17"), (&b, "19")] {
        assert_waiting(handle, expected.tip).await;
        let status = handle.status().await.unwrap();
        assert_eq!((status.height, status.chainwork), (77, 1232));
        assert_eq!(status.next_target, target(hard_quantum));
        assert_eq!(status.state_root, expected.state_root());
        assert_eq!(mining(handle).await["telemetry"]["blocks_found"], found);
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    drop(link);

    for mut cfg in [a_cfg, b_cfg] {
        {
            let store = ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
            assert_eq!(store.ledger(), &expected);
            let rewards = store.ledger().rewards.as_ref().unwrap();
            assert_eq!(rewards.minted, 77 * INITIAL_SUBSIDY);
            assert_eq!(rewards.locked_balance(&common_miner), 59 * INITIAL_SUBSIDY);
            assert_eq!(rewards.locked_balance(&[71; 32]), 17 * INITIAL_SUBSIDY);
            assert_eq!(rewards.locked_balance(&[72; 32]), INITIAL_SUBSIDY);
            assert_eq!(rewards.pending.len(), 77);
            if cfg.miner == [72; 32] {
                assert_eq!(store.state_at(&easy.tip), Some(&easy));
                assert!(store.block_by_hash(&easy.tip).is_some());
                assert_ne!(store.block(77).unwrap().unwrap().id(), easy.tip);
            }
            for height in 60..=77 {
                let block = store.block(height).unwrap().unwrap();
                let expected_target = target(if height == 60 { 1 << 60 } else { hard_quantum });
                assert_eq!(block.header.target, expected_target);
                assert!(block.id() <= expected_target);
            }
        }
        cfg.network = None;
        cfg.mining = true;
        let clock = clock::Clock::default();
        clock.set([4000]);
        let (handle, task) = start_with_clock(cfg, clock).unwrap();
        let status = handle.status().await.unwrap();
        assert_eq!(status.tip, expected.tip);
        assert_eq!(status.chainwork, 1232);
        assert_eq!(status.next_target, target(hard_quantum));
        assert_eq!(status.state_root, expected.state_root());
        assert_waiting(&handle, expected.tip).await;
        assert_eq!(mining(&handle).await["telemetry"]["attempts"], "0");
        handle.shutdown().await.unwrap();
        task.await.unwrap().unwrap();
    }
}
