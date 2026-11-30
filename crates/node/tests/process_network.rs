//! Three OS processes, real TCP/Noise streams, late observer, persisted results.
use ed25519_dalek::SigningKey;
use rubik_core::{Genesis, Transaction};
use rubik_node::{network::NetworkConfig, Config};
use std::{
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

#[test]
fn three_processes_exchange_mine_and_sync_a_late_observer() {
    let dir = tempfile::tempdir().unwrap();
    let seed_port = port();
    let genesis = Genesis {
        timing: None,
        monetary_policy: None,
        chain_id: 909,
        difficulty_bits: 4,
        allocations: vec![(
            SigningKey::from_bytes(&[1; 32]).verifying_key().to_bytes(),
            1000,
        )],
    };
    let tx = Transaction::sign(&SigningKey::from_bytes(&[1; 32]), 909, [2; 32], 100, 1, 0);
    let tx_path = dir.path().join("transfer.json");
    std::fs::write(&tx_path, serde_json::to_vec(&tx).unwrap()).unwrap();
    let mut processes = vec![];
    for i in 0..3 {
        if i == 2 {
            std::thread::sleep(Duration::from_secs(4));
        }
        let config = Config {
            api: None,
            database: format!("node{i}.redb"),
            genesis: genesis.clone(),
            miner: [3; 32],
            mining: i == 1,
            mining_backend: Default::default(),
            tick_ms: 100,
            hashes_per_tick: 256,
            pool_entries: 100,
            pool_bytes: 100_000,
            queue_capacity: 16,
            stop_after_blocks: None,
            run_for_ms: Some(if i == 0 {
                10_000
            } else if i == 1 {
                3_500
            } else {
                5_000
            }),
            network: Some(NetworkConfig {
                identity_file: None,
                listen: format!("/ip4/127.0.0.1/tcp/{}", if i == 0 { seed_port } else { 0 }),
                bootstrap: if i == 0 {
                    vec![]
                } else {
                    vec![format!("/ip4/127.0.0.1/tcp/{seed_port}")]
                },
                mdns: false,
                sync_ms: 100,
                max_peers: 8,
            }),
        };
        let config_path = dir.path().join(format!("node{i}.json"));
        std::fs::write(&config_path, serde_json::to_vec(&config).unwrap()).unwrap();
        let output = std::fs::File::create(dir.path().join(format!("output{i}.json"))).unwrap();
        let log = std::fs::File::create(dir.path().join(format!("log{i}.jsonl"))).unwrap();
        let mut command = Command::new(env!("CARGO_BIN_EXE_rubik-node"));
        command
            .arg("run")
            .arg(config_path)
            .stdout(Stdio::from(output))
            .stderr(Stdio::from(log));
        if i == 0 {
            command.arg(&tx_path);
        }
        processes.push(Process(command.spawn().unwrap()));
    }
    let deadline = Instant::now() + Duration::from_secs(25);
    for (i, process) in processes.iter_mut().enumerate() {
        loop {
            if let Some(status) = process.0.try_wait().unwrap() {
                assert!(
                    status.success(),
                    "node {i} failed: {}",
                    std::fs::read_to_string(dir.path().join(format!("log{i}.jsonl"))).unwrap()
                );
                break;
            }
            assert!(Instant::now() < deadline, "node process did not stop");
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    let mut states = vec![];
    for i in 0..3 {
        let store =
            rubik_storage::ChainStore::open(dir.path().join(format!("node{i}.redb")), &genesis)
                .unwrap();
        assert!(
            store.ledger().height > 16,
            "must exercise more than one block batch"
        );
        assert_eq!(store.ledger().state.0[&[2; 32]].balance, 100);
        states.push((
            store.ledger().tip,
            store.ledger().state.root(),
            store.ledger().height,
        ));
    }
    // A last empty block may remain private when the miner's process exits.
    // The two live observers must converge, and all three must execute the transfer.
    assert_eq!(states[0], states[2]);
    assert_eq!(states[0].1, states[1].1);
    assert!(states[1].2 >= states[0].2);
}
