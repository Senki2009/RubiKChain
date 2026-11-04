use rubik_node::Config;
use serde_json::{json, Value};
use std::{path::Path, process::Command};

fn cli(args: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_rubik-node"))
        .args(args)
        .output()
        .unwrap()
}
fn spec() -> Value {
    json!({"chain_id":"2026110201", "difficulty_bits":4, "allocations":[],
        "miner":hex::encode([3;32]), "mining":false, "listen":"/ip4/127.0.0.1/tcp/0",
        "bootstrap":[], "api_listen":"127.0.0.1:0"})
}
fn generate(root: &Path, name: &str, value: &Value) -> Config {
    let input = root.join(format!("{name}-spec.json"));
    let out = root.join(name);
    std::fs::write(&input, serde_json::to_vec(value).unwrap()).unwrap();
    let result = cli(&["init-node", input.to_str().unwrap(), out.to_str().unwrap()]);
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let path = out.join("node.json");
    let check = cli(&["check-config", path.to_str().unwrap()]);
    assert!(check.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&check.stdout).unwrap(),
        serde_json::from_slice::<Value>(&result.stdout).unwrap()
    );
    assert!(!out.join("chain.redb").exists());
    let mut config: Config = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    config.database = out.join("chain.redb").to_string_lossy().into_owned();
    config
}

#[test]
fn generated_configs_are_explicit_and_never_overwrite() {
    let dir = tempfile::tempdir().unwrap();
    let config = generate(dir.path(), "node", &spec());
    assert!(!config.mining);
    assert!(!config.network.as_ref().unwrap().mdns);
    assert!(config.api.unwrap().listen.ip().is_loopback());
    let path = dir.path().join("node/node.json");
    let before = std::fs::read(&path).unwrap();
    assert!(!cli(&[
        "init-node",
        dir.path().join("node-spec.json").to_str().unwrap(),
        dir.path().join("node").to_str().unwrap()
    ])
    .status
    .success());
    assert_eq!(std::fs::read(path).unwrap(), before);
    for (index, invalid) in [
        json!({"chain_id":"01"}),
        json!({"difficulty_bits":0}),
        json!({"miner":"bad"}),
        json!({"api_listen":"0.0.0.0:42001"}),
        json!({"private_key":"not accepted"}),
        json!({"listen":"not a multiaddr"}),
        json!({"allocations":[{"address":hex::encode([1;32]),"balance":"18446744073709551616"}]}),
    ]
    .into_iter()
    .enumerate()
    {
        let mut input = spec();
        input
            .as_object_mut()
            .unwrap()
            .extend(invalid.as_object().unwrap().clone());
        let file = dir.path().join("invalid.json");
        std::fs::write(&file, serde_json::to_vec(&input).unwrap()).unwrap();
        let out = dir.path().join(format!("bad{index}"));
        assert!(
            !cli(&["init-node", file.to_str().unwrap(), out.to_str().unwrap()])
                .status
                .success()
        );
        assert!(!out.exists());
    }
}

#[tokio::test]
async fn generated_nodes_sync_with_identical_genesis() {
    let dir = tempfile::tempdir().unwrap();
    let config = generate(dir.path(), "seed", &spec());
    let genesis = config.genesis.ledger().unwrap().tip;
    let (seed, seed_task) = rubik_node::start(config.clone()).unwrap();
    let peer_id = seed.status().await.unwrap().peer_id.unwrap();
    let address = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            if let Some(address) = seed.status().await.unwrap().listen_addresses.first() {
                break address.clone();
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let mut observer_spec = spec();
    observer_spec["bootstrap"] = json!([address]);
    let observer_config = generate(dir.path(), "observer", &observer_spec);
    assert_eq!(observer_config.genesis.ledger().unwrap().tip, genesis);
    let (observer, observer_task) = rubik_node::start(observer_config).unwrap();
    seed.set_mining(true).await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(15), async {
        while observer.status().await.unwrap().height == 0 {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap();
    seed.set_mining(false).await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            if seed.status().await.unwrap().tip == observer.status().await.unwrap().tip {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap();
    observer.shutdown().await.unwrap();
    seed.shutdown().await.unwrap();
    observer_task.await.unwrap().unwrap();
    seed_task.await.unwrap().unwrap();
    let (restarted, task) = rubik_node::start(config).unwrap();
    assert_eq!(
        restarted.status().await.unwrap().peer_id.as_deref(),
        Some(peer_id.as_str())
    );
    restarted.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[test]
fn generated_rubikcoin_config_has_distinct_genesis_and_no_allocations() {
    let dir = tempfile::tempdir().unwrap();
    let mut value = spec();
    let legacy = generate(dir.path(), "legacy", &value);
    value["monetary_policy"] = json!("rubik_coin_v1");
    let coin = generate(dir.path(), "coin", &value);
    assert!(coin.genesis.ledger().unwrap().rewards.is_some());
    assert_ne!(
        coin.genesis.ledger().unwrap().tip,
        legacy.genesis.ledger().unwrap().tip
    );
    value["allocations"] = json!([{"address":hex::encode([1;32]),"balance":"1"}]);
    let file = dir.path().join("premine.json");
    std::fs::write(&file, serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(!cli(&[
        "init-node",
        file.to_str().unwrap(),
        dir.path().join("premine").to_str().unwrap()
    ])
    .status
    .success());
    assert!(!dir.path().join("premine").exists());
}
