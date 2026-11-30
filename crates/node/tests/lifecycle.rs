use ed25519_dalek::SigningKey;
use rubik_core::{Block, Genesis, Ledger, Transaction};
use rubik_node::{start, Config};
use tokio::time::{timeout, Duration};

fn key() -> SigningKey {
    SigningKey::from_bytes(&[1; 32])
}
fn config(dir: &std::path::Path) -> Config {
    Config {
        api: None,
        database: dir.join("node.redb").to_string_lossy().into_owned(),
        genesis: Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 42,
            difficulty_bits: 4,
            allocations: vec![(key().verifying_key().to_bytes(), 1000)],
        },
        miner: [3; 32],
        mining: false,
        mining_backend: Default::default(),
        tick_ms: 10,
        hashes_per_tick: 64,
        pool_entries: 10,
        pool_bytes: 100_000,
        queue_capacity: 8,
        stop_after_blocks: None,
        network: None,
        run_for_ms: None,
    }
}
fn transfer() -> Transaction {
    Transaction::sign(&key(), 42, [2; 32], 10, 1, 0)
}
fn mine(ledger: &Ledger, miner: u8, txs: Vec<Transaction>) -> Block {
    let mut block = Block::candidate(ledger, [miner; 32], txs).unwrap();
    block.mine(100_000).unwrap();
    block
}

#[tokio::test]
async fn submitted_transfer_is_mined_and_restart_preserves_chain() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    cfg.mining = true;
    cfg.stop_after_blocks = Some(2);
    let (handle, task) = start(cfg.clone()).unwrap();
    handle
        .submit(serde_json::to_vec(&transfer()).unwrap())
        .await
        .unwrap();
    let result = timeout(Duration::from_secs(5), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(result.height, 2);
    assert_eq!(result.pending, 0);
    let store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
    assert_eq!(store.ledger().state.0[&[2; 32]].balance, 10);
    drop(store);
    cfg.mining = false;
    let (handle, task) = start(cfg).unwrap();
    assert_eq!(handle.status().await.unwrap().tip, result.tip);
    handle.shutdown().await.unwrap();
    timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn import_reorg_requeues_disconnected_transaction_and_new_block_removes_it() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let root = cfg.genesis.ledger().unwrap();
    let (handle, task) = start(cfg).unwrap();
    let tx = transfer();
    handle
        .submit(serde_json::to_vec(&tx).unwrap())
        .await
        .unwrap();
    let a = mine(&root, 3, vec![tx.clone()]);
    handle
        .import(serde_json::to_vec(&a).unwrap())
        .await
        .unwrap();
    assert_eq!(handle.status().await.unwrap().pending, 0);
    let b = mine(&root, 4, vec![]);
    let mut branch = root;
    branch.apply(&b).unwrap();
    let b2 = mine(&branch, 4, vec![]);
    branch.apply(&b2).unwrap();
    for block in [&b, &b2] {
        handle
            .import(serde_json::to_vec(block).unwrap())
            .await
            .unwrap();
    }
    let status = handle.status().await.unwrap();
    assert_eq!(status.tip, b2.id());
    assert_eq!(status.pending, 1);
    let b3 = mine(&branch, 4, vec![tx]);
    handle
        .import(serde_json::to_vec(&b3).unwrap())
        .await
        .unwrap();
    assert_eq!(handle.status().await.unwrap().pending, 0);
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn invalid_commands_do_not_stop_node_and_dropping_handles_shuts_it_down() {
    let dir = tempfile::tempdir().unwrap();
    let (handle, task) = start(config(dir.path())).unwrap();
    assert!(handle.submit(vec![0; 4097]).await.is_err());
    assert!(handle.import(vec![0; 1024 * 1024 + 1]).await.is_err());
    assert!(handle.submit(b"{}".to_vec()).await.is_err());
    assert!(handle.import(b"{}".to_vec()).await.is_err());
    assert_eq!(handle.status().await.unwrap().height, 0);
    drop(handle);
    timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn shutdown_interrupts_unsolved_mining_without_waiting_for_a_block() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    cfg.genesis.difficulty_bits = 24;
    cfg.hashes_per_tick = 1;
    cfg.mining = true;
    let (handle, task) = start(cfg).unwrap();
    tokio::time::sleep(Duration::from_millis(30)).await;
    handle.shutdown().await.unwrap();
    timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

#[test]
fn invalid_configuration_is_rejected_before_database_creation() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    cfg.hashes_per_tick = 0;
    assert!(start(cfg.clone()).is_err());
    assert!(!std::path::Path::new(&cfg.database).exists());
}

#[test]
fn cli_config_run_and_restart_are_reproducible() {
    let dir = tempfile::tempdir().unwrap();
    let config = dir.path().join("node.json");
    let binary = env!("CARGO_BIN_EXE_rubik-node");
    let init = std::process::Command::new(binary)
        .arg("init-demo")
        .arg(&config)
        .output()
        .unwrap();
    assert!(init.status.success());
    let init_again = std::process::Command::new(binary)
        .arg("init-demo")
        .arg(&config)
        .output()
        .unwrap();
    assert!(!init_again.status.success());
    for expected in [2, 4] {
        let output = std::process::Command::new(binary)
            .arg("run")
            .arg(&config)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let status: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(status["height"], expected);
    }
}
