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

async fn assert_confirmed(
    handle: &Handle,
    transfers: &[(Transaction, Hash, u64)],
    tip_height: u64,
) {
    for (tx, block, height) in transfers {
        let found = read(handle, api::Read::Transaction(tx.id())).await;
        assert_eq!(found["status"], "confirmed");
        assert_eq!(found["block"], hex::encode(block));
        assert_eq!(found["height"], height.to_string());
        assert_eq!(
            found["confirmations"],
            (tip_height - height + 1).to_string()
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn repeated_partitions_merge_pending_sequences_without_duplicate_rewards() {
    let dir = tempfile::tempdir().unwrap();
    let keys = [
        SigningKey::from_bytes(&[91; 32]),
        SigningKey::from_bytes(&[92; 32]),
    ];
    let senders = keys.each_ref().map(|key| key.verifying_key().to_bytes());
    let recipient = [95; 32];
    let a_cfg = config(dir.path(), "repeated_a", [93; 32]);
    let mut b_cfg = config(dir.path(), "repeated_b", [94; 32]);
    b_cfg.mining = false;
    let miners = [a_cfg.miner, b_cfg.miner];
    let mut expected = a_cfg.genesis.ledger().unwrap();
    {
        let mut store = ChainStore::open(&a_cfg.database, &a_cfg.genesis).unwrap();
        for height in 1..=119 {
            let block = extend(
                &mut expected,
                senders[((height - 1) % 2) as usize],
                1000 + height,
            );
            store.append(&block).unwrap();
        }
    }
    let clocks = [clock::Clock::default(), clock::Clock::default()];
    for clock in &clocks {
        clock.set([1119]);
    }
    let (a, a_task) = start_with_clock(a_cfg.clone(), clocks[0].clone()).unwrap();
    let listening = wait_for(&a, "repeated partition listener", |s| {
        !s.listen_addresses.is_empty()
    })
    .await;
    let link = partition::Link::new(listening.listen_addresses[0].clone()).await;
    b_cfg.network.as_mut().unwrap().bootstrap = vec![link.address.clone()];
    let (b, b_task) = start_with_clock(b_cfg.clone(), clocks[1].clone()).unwrap();
    let handles = [&a, &b];
    wait_for(&b, "funded common prefix", |s| s.tip == expected.tip).await;
    wait_for(&a, "initial peer", |s| s.peers == 1).await;
    b.set_mining(true).await.unwrap();
    let mut canonical = Vec::new();
    let mut orphans = Vec::new();

    for round in 0..3 {
        let loser = round % 2;
        let winner = 1 - loser;
        link.set_connected(false).await;
        for handle in handles {
            wait_for(handle, "repeated disconnect", |s| s.peers == 0).await;
        }
        let mut losing = expected.clone();
        let nonce = (round * 3) as u64;
        let returning: Vec<_> = (0..3)
            .map(|offset| {
                Transaction::sign(
                    &keys[0],
                    a_cfg.genesis.chain_id,
                    recipient,
                    1000 + nonce + offset,
                    2 + offset,
                    nonce + offset,
                )
            })
            .collect();
        // Two confirmed orphan transfers plus an existing pending successor.
        // Reconciliation must merge all three, not drop the pending nonce gap.
        for tx in &returning[..2] {
            handles[loser]
                .submit(serde_json::to_vec(tx).unwrap())
                .await
                .unwrap();
            let block = payment_block(&mut losing, miners[loser], vec![tx.clone()]);
            clocks[loser].set([1000 + losing.height]);
            let status = wait_for(handles[loser], "isolated payment stream", |s| {
                s.tip == losing.tip
            })
            .await;
            assert_eq!(status.peers, 0);
            orphans.push((loser, block));
        }
        handles[loser]
            .submit(serde_json::to_vec(&returning[2]).unwrap())
            .await
            .unwrap();
        assert_eq!(handles[loser].status().await.unwrap().pending, 1);
        assert_eq!(
            read(handles[loser], api::Read::Transaction(returning[2].id())).await["status"],
            "pending"
        );

        for offset in 0..3 {
            let txs = if offset < 2 {
                let tx = Transaction::sign(
                    &keys[1],
                    a_cfg.genesis.chain_id,
                    recipient,
                    2000 + nonce + offset,
                    5 + offset,
                    nonce + offset,
                );
                handles[winner]
                    .submit(serde_json::to_vec(&tx).unwrap())
                    .await
                    .unwrap();
                vec![tx]
            } else {
                vec![]
            };
            let block = payment_block(&mut expected, miners[winner], txs.clone());
            clocks[winner].set([1000 + expected.height]);
            let status = wait_for(handles[winner], "winning payment stream", |s| {
                s.tip == expected.tip
            })
            .await;
            assert_eq!(status.peers, 0);
            canonical.extend(txs.into_iter().map(|tx| (tx, block.id(), expected.height)));
        }
        assert!(expected.chainwork > losing.chainwork);
        link.set_connected(true).await;
        for handle in handles {
            wait_for(handle, "merge and relay orphan plus pending nonces", |s| {
                s.tip == expected.tip && s.pending == 3 && s.peers == 1
            })
            .await;
            assert_eq!(
                handle.status().await.unwrap().state_root,
                expected.state_root()
            );
            assert_eq!(
                handle.account(senders[0]).await.unwrap().unwrap().nonce,
                nonce
            );
            assert_eq!(
                handle.account(senders[1]).await.unwrap().unwrap().nonce,
                nonce + 2
            );
            for tx in &returning {
                let found = read(handle, api::Read::Transaction(tx.id())).await;
                assert_eq!(found["status"], "pending");
                assert!(found.get("block").is_none());
                assert!(found.get("confirmations").is_none());
            }
            assert_confirmed(handle, &canonical, expected.height).await;
        }
        let block = payment_block(&mut expected, miners[winner], returning.clone());
        clocks[winner].set([1000 + expected.height]);
        for handle in handles {
            wait_for(handle, "merged sequence confirmed exactly once", |s| {
                s.tip == expected.tip && s.pending == 0
            })
            .await;
        }
        canonical.extend(
            returning
                .into_iter()
                .map(|tx| (tx, block.id(), expected.height)),
        );

        // Keep payments flowing between partitions, through the opposite miner.
        let tx = Transaction::sign(
            &keys[1],
            a_cfg.genesis.chain_id,
            recipient,
            2000 + nonce + 2,
            7,
            nonce + 2,
        );
        handles[winner]
            .submit(serde_json::to_vec(&tx).unwrap())
            .await
            .unwrap();
        wait_for(handles[loser], "connected payment relay", |s| {
            s.pending == 1
        })
        .await;
        let block = payment_block(&mut expected, miners[loser], vec![tx.clone()]);
        clocks[loser].set([1000 + expected.height]);
        canonical.push((tx, block.id(), expected.height));
        for handle in handles {
            wait_for(handle, "cycle settled", |s| {
                s.tip == expected.tip && s.pending == 0
            })
            .await;
            assert_eq!(
                handle.status().await.unwrap().state_root,
                expected.state_root()
            );
            assert_confirmed(handle, &canonical, expected.height).await;
        }
    }
    assert_eq!(expected.height, 134);
    assert_eq!(canonical.len(), 18);
    assert_eq!(orphans.len(), 6);
    // Mature every canonical fee. All tail rewards remain locked, so the final
    // balances of the two miners independently expose duplicate/orphan credits.
    for height in 135..=234 {
        extend(&mut expected, miners[1], 1000 + height);
        clocks[1].set([1000 + height]);
        wait_for(&b, "repeated partition fee maturity", |s| {
            s.tip == expected.tip
        })
        .await;
    }
    wait_for(&a, "final observer convergence", |s| s.tip == expected.tip).await;
    assert_eq!(expected.chainwork, 75_456);
    for handle in handles {
        assert_eq!(
            handle.status().await.unwrap().state_root,
            expected.state_root()
        );
        assert_eq!(handle.status().await.unwrap().pending, 0);
        assert_confirmed(handle, &canonical, expected.height).await;
        for sender in senders {
            assert_eq!(handle.account(sender).await.unwrap().unwrap().nonce, 9);
        }
        assert_eq!(
            handle.account(senders[0]).await.unwrap().unwrap().balance,
            60 * INITIAL_SUBSIDY - 9036 - 27
        );
        assert_eq!(
            handle.account(senders[1]).await.unwrap().unwrap().balance,
            59 * INITIAL_SUBSIDY - 18036 - 54
        );
        assert_eq!(
            handle.account(recipient).await.unwrap().unwrap().balance,
            27072
        );
        for (miner, balance, locked) in [
            (miners[0], 6 * INITIAL_SUBSIDY + 34, 0),
            (miners[1], 9 * INITIAL_SUBSIDY + 47, 100 * INITIAL_SUBSIDY),
        ] {
            let account = read(handle, api::Read::Account(miner)).await;
            assert_eq!(account["balance"], balance.to_string());
            assert_eq!(account["locked_rewards"], locked.to_string());
        }
    }
    for (owner, block) in &orphans {
        assert_eq!(
            read(handles[*owner], api::Read::BlockHash(block.id())).await["canonical"],
            false
        );
    }
    for handle in handles {
        handle.shutdown().await.unwrap();
    }
    a_task.await.unwrap().unwrap();
    b_task.await.unwrap().unwrap();
    drop(link);
    for mut cfg in [a_cfg, b_cfg] {
        {
            let store = ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
            assert_eq!(store.ledger(), &expected);
            for (tx, block, _) in &canonical {
                assert_eq!(store.transaction_block(&tx.id()).unwrap().id(), *block);
            }
            let rewards = store.ledger().rewards.as_ref().unwrap();
            let balance: u64 = store.ledger().state.0.values().map(|a| a.balance).sum();
            let locked: u64 = rewards.pending.values().map(|(_, amount)| amount).sum();
            assert_eq!(rewards.minted, 234 * INITIAL_SUBSIDY);
            assert_eq!(balance + locked, rewards.minted);
        }
        cfg.network = None;
        cfg.mining = false;
        let (handle, task) = start_with_clock(cfg, clock::Clock::default()).unwrap();
        let status = handle.status().await.unwrap();
        assert_eq!(status.tip, expected.tip);
        assert_eq!(status.state_root, expected.state_root());
        assert_eq!(status.pending, 0);
        assert_confirmed(&handle, &canonical, expected.height).await;
        handle.shutdown().await.unwrap();
        task.await.unwrap().unwrap();
    }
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
