use ed25519_dalek::SigningKey;
use rubik_core::{Block, Genesis, Transaction};
use rubik_storage::ChainStore;

fn setup() -> (Genesis, SigningKey) {
    let key = SigningKey::from_bytes(&[7; 32]);
    let address = key.verifying_key().to_bytes();
    (
        Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 7,
            difficulty_bits: 4,
            allocations: vec![(address, 1000)],
        },
        key,
    )
}

#[test]
fn persists_replays_and_continues_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("chain.redb");
    let (genesis, key) = setup();
    let expected;
    {
        let mut store = ChainStore::open(&path, &genesis).unwrap();
        let tx = Transaction::sign(&key, 7, [8; 32], 50, 1, 0);
        let block = mined(store.ledger(), &key, vec![tx]).unwrap();
        store.append(&block).unwrap();
        assert_eq!(store.block(1).unwrap(), Some(block.clone()));
        assert!(store.block(2).unwrap().is_none());
        expected = store.ledger().clone();
        assert!(store.append(&block).is_err());
        assert_eq!(store.ledger(), &expected);
    }
    let mut store = ChainStore::open(&path, &genesis).unwrap();
    assert_eq!(store.ledger(), &expected);
    let block = mined(store.ledger(), &key, vec![]).unwrap();
    store.append(&block).unwrap();
    assert_eq!(store.ledger().height, 2);
}

#[test]
fn rejects_other_genesis_without_changing_history() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("chain.redb");
    let (genesis, _) = setup();
    drop(ChainStore::open(&path, &genesis).unwrap());
    let mut wrong = genesis.clone();
    wrong.allocations[0].1 += 1;
    assert!(ChainStore::open(&path, &wrong).is_err());
    assert_eq!(
        ChainStore::open(&path, &genesis).unwrap().ledger().height,
        0
    );
}

#[test]
fn restart_rejects_tampered_block_and_tip_metadata() {
    use redb::{Database, TableDefinition};
    let blocks: TableDefinition<u64, &[u8]> = TableDefinition::new("blocks_v0");
    let meta: TableDefinition<&str, &[u8]> = TableDefinition::new("metadata_v0");
    for tamper_block in [true, false] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("chain.redb");
        let (genesis, key) = setup();
        {
            let mut store = ChainStore::open(&path, &genesis).unwrap();
            let block = mined(store.ledger(), &key, vec![]).unwrap();
            store.append(&block).unwrap();
        }
        {
            let db = Database::create(&path).unwrap();
            let write = db.begin_write().unwrap();
            if tamper_block {
                write
                    .open_table(blocks)
                    .unwrap()
                    .insert(1, b"{}".as_slice())
                    .unwrap();
            } else {
                write
                    .open_table(meta)
                    .unwrap()
                    .insert("tip", [0u8; 32].as_slice())
                    .unwrap();
            }
            write.commit().unwrap();
        }
        assert!(ChainStore::open(&path, &genesis).is_err());
    }
}

fn mined(
    ledger: &rubik_core::Ledger,
    key: &SigningKey,
    transactions: Vec<Transaction>,
) -> rubik_core::Result<Block> {
    let mut block = Block::candidate(ledger, key.verifying_key().to_bytes(), transactions)?;
    block.mine(100_000)?;
    Ok(block)
}

#[test]
fn reorganization_restores_balances_and_persists_side_branches() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("forks.redb");
    let (genesis, key) = setup();
    let root = genesis.ledger().unwrap();
    let a = mined(
        &root,
        &key,
        vec![Transaction::sign(&key, 7, [8; 32], 50, 1, 0)],
    )
    .unwrap();
    let b = mined(
        &root,
        &key,
        vec![Transaction::sign(&key, 7, [9; 32], 70, 1, 0)],
    )
    .unwrap();
    let (winner, loser) = if a.id() < b.id() { (a, b) } else { (b, a) };
    {
        let mut store = ChainStore::open(&path, &genesis).unwrap();
        store.append(&winner).unwrap();
        store.append(&loser).unwrap();
        assert_eq!(store.ledger().tip, winner.id());
    }
    let expected;
    {
        let mut store = ChainStore::open(&path, &genesis).unwrap();
        assert!(store.block_by_hash(&loser.id()).is_some());
        let extension = mined(store.state_at(&loser.id()).unwrap(), &key, vec![]).unwrap();
        store.append(&extension).unwrap();
        assert_eq!(store.block(1).unwrap(), Some(loser.clone()));
        assert!(!store
            .ledger()
            .state
            .0
            .contains_key(&winner.transactions[0].recipient));
        assert_eq!(
            store.ledger().state.0[&loser.transactions[0].recipient].balance,
            loser.transactions[0].amount
        );
        assert_eq!(
            store.ledger().state.0[&key.verifying_key().to_bytes()].nonce,
            1
        );
        assert_eq!(
            store
                .ledger()
                .state
                .0
                .values()
                .map(|a| a.balance)
                .sum::<u64>(),
            1000
        );
        expected = store.ledger().clone();
    }
    let store = ChainStore::open(&path, &genesis).unwrap();
    assert_eq!(store.ledger(), &expected);
    assert!(store.block_by_hash(&winner.id()).is_some());
}

#[test]
fn rubikcoin_rewards_replay_with_maturity_and_reject_legacy_genesis() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("coin.redb");
    let genesis = Genesis {
        timing: None,
        monetary_policy: Some(rubik_core::monetary::MonetaryPolicy::RubikCoinV1),
        chain_id: 991,
        difficulty_bits: 1,
        allocations: vec![],
    };
    let expected;
    {
        let mut store = ChainStore::open(&path, &genesis).unwrap();
        for _ in 0..102 {
            let mut block = Block::candidate(store.ledger(), [7; 32], vec![]).unwrap();
            block.mine(1000).unwrap();
            store.append(&block).unwrap();
        }
        expected = store.ledger().clone();
    }
    {
        let store = ChainStore::open(&path, &genesis).unwrap();
        assert_eq!(store.ledger(), &expected);
        assert_eq!(
            store.ledger().state.0[&[7; 32]].balance,
            2 * rubik_core::monetary::INITIAL_SUBSIDY
        );
        assert_eq!(store.ledger().rewards.as_ref().unwrap().pending.len(), 100);
    }
    let mut legacy = genesis.clone();
    legacy.monetary_policy = None;
    assert!(ChainStore::open(&path, &legacy).is_err());
}

#[test]
fn timed_difficulty_replays_across_epoch_and_rejects_untimed_genesis() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("timed.redb");
    let mut g = Genesis {
        timing: Some(rubik_core::timing::TimingConfig { genesis_time: 1000 }),
        monetary_policy: Some(rubik_core::monetary::MonetaryPolicy::RubikCoinV1),
        chain_id: 883,
        difficulty_bits: 4,
        allocations: vec![],
    };
    let expected;
    {
        let mut store = ChainStore::open(&path, &g).unwrap();
        for h in 1..=61 {
            let mut block =
                Block::candidate_at(store.ledger(), [3; 32], vec![], Some(1000 + h * 30)).unwrap();
            block.mine(10000).unwrap();
            store.append(&block).unwrap();
        }
        expected = store.ledger().clone();
    }
    assert_eq!(ChainStore::open(&path, &g).unwrap().ledger(), &expected);
    g.timing = None;
    assert!(ChainStore::open(&path, &g).is_err());
}
