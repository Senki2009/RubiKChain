//! Real TCP partition/recovery with test clocks and transfers funded by mature rewards.
use super::*;
use ed25519_dalek::SigningKey;

async fn read(handle: &Handle, query: api::Read) -> serde_json::Value {
    handle
        .request(|reply| Command::Query(query, reply))
        .await
        .unwrap()
}

fn payment_block(ledger: &mut rubik_core::Ledger, miner: Address, txs: Vec<Transaction>) -> Block {
    let time = 1000 + ledger.height + 1;
    let mut block = Block::candidate_at(ledger, miner, txs, Some(time)).unwrap();
    block.mine(100_000).unwrap();
    ledger.apply(&block).unwrap();
    block
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn partition_requeues_nonce_sequence_and_matures_fees_on_new_branch() {
    let dir = tempfile::tempdir().unwrap();
    let key = SigningKey::from_bytes(&[81; 32]);
    let sender = key.verifying_key().to_bytes();
    let a_cfg = config(dir.path(), "orphan_miner", [82; 32]);
    let mut b_cfg = config(dir.path(), "winning_miner", [83; 32]);
    b_cfg.mining = false;
    let payments = [
        Transaction::sign(&key, a_cfg.genesis.chain_id, [84; 32], 125_000_000, 3, 0),
        Transaction::sign(&key, a_cfg.genesis.chain_id, [85; 32], 25_000_000, 5, 1),
    ];
    let mut common = a_cfg.genesis.ledger().unwrap();
    {
        // Prepare only the common prefix. Both fork branches and fee maturity
        // below are mined by live actors, never imported as fixture blocks.
        let mut store = ChainStore::open(&a_cfg.database, &a_cfg.genesis).unwrap();
        for height in 1..=101 {
            let block = extend(&mut common, sender, 1000 + height);
            store.append(&block).unwrap();
        }
    }
    assert_eq!(common.state.0[&sender].balance, INITIAL_SUBSIDY);
    let a_clock = clock::Clock::default();
    let b_clock = clock::Clock::default();
    a_clock.set([1101]);
    b_clock.set([1101]);
    let (a, a_task) = start_with_clock(a_cfg.clone(), a_clock.clone()).unwrap();
    let listening = wait_for(&a, "source listener", |s| !s.listen_addresses.is_empty()).await;
    let link = partition::Link::new(listening.listen_addresses[0].clone()).await;
    b_cfg.network.as_mut().unwrap().bootstrap = vec![link.address.clone()];
    let (b, b_task) = start_with_clock(b_cfg.clone(), b_clock.clone()).unwrap();
    wait_for(&b, "matured common prefix", |s| s.tip == common.tip).await;
    wait_for(&a, "initial connection", |s| s.peers == 1).await;
    b.set_mining(true).await.unwrap();
    link.set_connected(false).await;
    wait_for(&a, "source partition", |s| s.peers == 0).await;
    wait_for(&b, "peer partition", |s| s.peers == 0).await;

    let mut losing = common.clone();
    let mut orphan_blocks = Vec::new();
    for tx in &payments {
        a.submit(serde_json::to_vec(tx).unwrap()).await.unwrap();
        let block = payment_block(&mut losing, a_cfg.miner, vec![tx.clone()]);
        a_clock.set([block.header.timestamp.unwrap()]);
        let status = wait_for(&a, "isolated transfer mined", |s| s.tip == losing.tip).await;
        assert_eq!(status.peers, 0);
        assert_eq!(status.pending, 0);
        let found = read(&a, api::Read::Transaction(tx.id())).await;
        assert_eq!(found["status"], "confirmed");
        assert_eq!(found["height"], losing.height.to_string());
        orphan_blocks.push(block);
    }
    assert_eq!(a.account(sender).await.unwrap().unwrap().nonce, 2);
    assert!(read(&b, api::Read::Transaction(payments[0].id()))
        .await
        .is_null());

    let mut expected = common;
    for height in 102..=104 {
        extend(&mut expected, b_cfg.miner, 1000 + height);
        b_clock.set([1000 + height]);
        let status = wait_for(&b, "isolated heavier fork", |s| s.tip == expected.tip).await;
        assert_eq!(status.peers, 0);
        assert_eq!(status.pending, 0);
    }
    assert!(expected.chainwork > losing.chainwork);
    assert_waiting(&a, losing.tip).await;
    assert_waiting(&b, expected.tip).await;
    // Restore only transport. No submit/import/restart: disconnected payments
    // must return nonce-first and reach the other miner via ordinary pool sync.
    link.set_connected(true).await;
    wait_for(&a, "adopt winning fork and requeue both nonces", |s| {
        s.tip == expected.tip && s.pending == 2
    })
    .await;
    wait_for(&b, "requeued payments relayed to peer", |s| {
        s.tip == expected.tip && s.pending == 2
    })
    .await;
    for handle in [&a, &b] {
        assert_eq!(handle.account(sender).await.unwrap().unwrap().nonce, 0);
        assert_eq!(
            handle.account(sender).await.unwrap().unwrap().balance,
            4 * INITIAL_SUBSIDY
        );
        assert_eq!(
            handle.status().await.unwrap().state_root,
            expected.state_root()
        );
        for tx in &payments {
            assert!(handle.account(tx.recipient).await.unwrap().is_none());
            let pending = read(handle, api::Read::Transaction(tx.id())).await;
            assert_eq!(pending["status"], "pending");
            assert!(pending.get("height").is_none());
            assert!(pending.get("confirmations").is_none());
        }
    }
    for block in &orphan_blocks {
        let orphan = read(&a, api::Read::BlockHash(block.id())).await;
        assert_eq!(orphan["canonical"], false);
    }
    // Higher fee on nonce 1 must not reorder it ahead of nonce 0.
    let confirmed = payment_block(&mut expected, b_cfg.miner, payments.to_vec());
    b_clock.set([1105]);
    for handle in [&a, &b] {
        wait_for(handle, "both transfers confirmed on winning branch", |s| {
            s.tip == expected.tip && s.pending == 0
        })
        .await;
        for tx in &payments {
            let found = read(handle, api::Read::Transaction(tx.id())).await;
            assert_eq!(found["status"], "confirmed");
            assert_eq!(found["height"], "105");
            assert_eq!(found["block"], hex::encode(confirmed.id()));
            assert_eq!(found["confirmations"], "1");
        }
    }
    // Cross two retargets with live mining. The observer's fixed clock admits
    // every timestamp within +120, but prevents it mining a competing block.
    for height in 106..=205 {
        extend(&mut expected, b_cfg.miner, 1000 + height);
        b_clock.set([1000 + height]);
        wait_for(&b, "mine until relocated fees mature", |s| {
            s.tip == expected.tip
        })
        .await;
        if height == 204 || height == 205 {
            wait_for(&a, "observer at fee maturity boundary", |s| {
                s.tip == expected.tip
            })
            .await;
            for handle in [&a, &b] {
                let account = read(handle, api::Read::Account(b_cfg.miner)).await;
                let (balance, locked) = if height == 204 {
                    (3 * INITIAL_SUBSIDY, 100 * INITIAL_SUBSIDY + 8)
                } else {
                    (4 * INITIAL_SUBSIDY + 8, 100 * INITIAL_SUBSIDY)
                };
                assert_eq!(account["balance"], balance.to_string());
                assert_eq!(account["locked_rewards"], locked.to_string());
                assert!(handle.account(a_cfg.miner).await.unwrap().is_none());
            }
        }
    }
    // Independent arithmetic: 60 blocks at work 16, 60 at 64, 60 at 256, then 25 at 1024.
    assert_eq!(expected.chainwork, 45_760);
    for handle in [&a, &b] {
        let status = handle.status().await.unwrap();
        assert_eq!(status.tip, expected.tip);
        assert_eq!(status.state_root, expected.state_root());
        assert_eq!(status.chainwork, 45_760);
        assert_eq!(status.pending, 0);
        assert_eq!(handle.account(sender).await.unwrap().unwrap().nonce, 2);
        assert_eq!(
            handle.account(sender).await.unwrap().unwrap().balance,
            101 * INITIAL_SUBSIDY - 150_000_000 - 8
        );
        for tx in &payments {
            assert_eq!(
                handle.account(tx.recipient).await.unwrap().unwrap().balance,
                tx.amount
            );
        }
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    drop(link);
    for mut cfg in [a_cfg.clone(), b_cfg.clone()] {
        {
            let store = ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
            assert_eq!(store.ledger(), &expected);
            for tx in &payments {
                assert_eq!(
                    store.transaction_block(&tx.id()).unwrap().id(),
                    confirmed.id()
                );
            }
            let rewards = store.ledger().rewards.as_ref().unwrap();
            let available: u64 = store.ledger().state.0.values().map(|a| a.balance).sum();
            let locked: u64 = rewards.pending.values().map(|(_, amount)| amount).sum();
            assert_eq!(rewards.minted, 205 * INITIAL_SUBSIDY);
            assert_eq!(available + locked, rewards.minted);
            assert_eq!(rewards.locked_balance(&a_cfg.miner), 0);
            assert_eq!(rewards.locked_balance(&b_cfg.miner), 100 * INITIAL_SUBSIDY);
            if cfg.miner == a_cfg.miner {
                assert_eq!(store.state_at(&losing.tip), Some(&losing));
            }
        }
        cfg.network = None;
        cfg.mining = false;
        let (handle, task) = start_with_clock(cfg, clock::Clock::default()).unwrap();
        let status = handle.status().await.unwrap();
        assert_eq!(status.tip, expected.tip);
        assert_eq!(status.state_root, expected.state_root());
        assert_eq!(status.chainwork, 45_760);
        assert_eq!(status.pending, 0);
        for tx in &payments {
            let found = read(&handle, api::Read::Transaction(tx.id())).await;
            assert_eq!(found["height"], "105");
            assert_eq!(found["confirmations"], "101");
            assert_eq!(found["block"], hex::encode(confirmed.id()));
        }
        handle.shutdown().await.unwrap();
        task.await.unwrap().unwrap();
    }
}
