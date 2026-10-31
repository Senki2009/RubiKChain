use aether_core::{Block, Genesis, Transaction};
use aether_storage::ChainStore;
use ed25519_dalek::SigningKey;

fn setup() -> (Genesis, SigningKey) {
    let key = SigningKey::from_bytes(&[7; 32]);
    let address = key.verifying_key().to_bytes();
    (
        Genesis {
            chain_id: 7,
            authority: address,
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
        let block = Block::propose(store.ledger(), &key, vec![tx]).unwrap();
        store.append(&block).unwrap();
        assert_eq!(store.block(1).unwrap(), Some(block.clone()));
        assert!(store.block(2).unwrap().is_none());
        expected = store.ledger().clone();
        assert!(store.append(&block).is_err());
        assert_eq!(store.ledger(), &expected);
    }
    let mut store = ChainStore::open(&path, &genesis).unwrap();
    assert_eq!(store.ledger(), &expected);
    let block = Block::propose(store.ledger(), &key, vec![]).unwrap();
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
            let block = Block::propose(store.ledger(), &key, vec![]).unwrap();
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
