use ed25519_dalek::SigningKey;
use rubik_core::{Block, Genesis, Transaction};
use rubik_node::{
    api::{self, ApiConfig, SignedTransaction},
    Config,
};
use serde_json::{json, Value};
use tokio::time::{timeout, Duration};

fn config(dir: &std::path::Path) -> Config {
    Config {
        api: None,
        database: dir.join("api.redb").to_string_lossy().into_owned(),
        genesis: Genesis {
            chain_id: 42,
            difficulty_bits: 4,
            allocations: vec![(
                SigningKey::from_bytes(&[1; 32]).verifying_key().to_bytes(),
                1000,
            )],
        },
        miner: [3; 32],
        mining: false,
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
fn api_config() -> ApiConfig {
    ApiConfig {
        listen: "127.0.0.1:0".parse().unwrap(),
        allowed_origins: vec!["http://localhost:3000".into()],
    }
}
fn transfer() -> Transaction {
    Transaction::sign(&SigningKey::from_bytes(&[1; 32]), 42, [2; 32], 10, 1, 0)
}
async fn get(client: &reqwest::Client, base: &str, path: &str) -> Value {
    client
        .get(format!("{base}{path}"))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap()
}

#[tokio::test]
async fn http_transfer_mining_queries_and_restart() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let address = server.address;
    let base = format!("http://{address}");
    let client = reqwest::Client::new();
    assert_eq!(get(&client, &base, "/v1/status").await["chainwork"], "0");
    let tx = transfer();
    let response = client
        .post(format!("{base}/v1/transactions"))
        .json(&SignedTransaction::from(&tx))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 202);
    let tx_path = format!("/v1/transactions/{}", hex::encode(tx.id()));
    assert_eq!(get(&client, &base, &tx_path).await["status"], "pending");
    handle.set_mining(true).await.unwrap();
    timeout(Duration::from_secs(5), async {
        loop {
            if get(&client, &base, &tx_path).await["status"] == "confirmed" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap();
    handle.set_mining(false).await.unwrap();
    let account = get(
        &client,
        &base,
        &format!("/v1/accounts/{}", hex::encode([2; 32])),
    )
    .await;
    assert_eq!(account["balance"], "10");
    let block = get(&client, &base, "/v1/blocks/1").await;
    assert_eq!(block["transactions"][0]["id"], hex::encode(tx.id()));
    assert_eq!(block["canonical"], true);
    assert_eq!(
        get(
            &client,
            &base,
            &format!("/v1/blocks/{}", block["id"].as_str().unwrap())
        )
        .await,
        block
    );
    let page = get(&client, &base, "/v1/blocks?limit=1").await;
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert!(page["items"][0].get("transactions").is_none());
    assert!(get(&client, &base, "/v1/blocks?before=1").await["items"]
        .as_array()
        .unwrap()
        .is_empty());
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
    assert_eq!(
        client
            .get(format!("{base}/v1/status"))
            .send()
            .await
            .unwrap()
            .status(),
        503
    );
    server.shutdown().await.unwrap();
    let listener = tokio::net::TcpListener::bind(address).await.unwrap();
    drop(listener);
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    assert_eq!(
        get(&client, &format!("http://{}", server.address), &tx_path).await["status"],
        "confirmed"
    );
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn http_reorg_removes_stale_confirmation_and_rebuilds_index() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let base = format!("http://{}", server.address);
    let client = reqwest::Client::new();
    let tx = transfer();
    let tx_path = format!("/v1/transactions/{}", hex::encode(tx.id()));
    let mut original =
        Block::candidate(&cfg.genesis.ledger().unwrap(), [3; 32], vec![tx.clone()]).unwrap();
    original.mine(100_000).unwrap();
    handle
        .import(serde_json::to_vec(&original).unwrap())
        .await
        .unwrap();
    assert_eq!(get(&client, &base, &tx_path).await["status"], "confirmed");
    let mut branch = cfg.genesis.ledger().unwrap();
    for _ in 0..2 {
        let mut block = Block::candidate(&branch, [4; 32], vec![]).unwrap();
        block.mine(100_000).unwrap();
        branch.apply(&block).unwrap();
        handle
            .import(serde_json::to_vec(&block).unwrap())
            .await
            .unwrap();
    }
    assert_eq!(get(&client, &base, &tx_path).await["status"], "pending");
    assert_eq!(
        get(
            &client,
            &base,
            &format!("/v1/blocks/{}", hex::encode(original.id()))
        )
        .await["canonical"],
        false
    );
    let page = get(&client, &base, "/v1/blocks?limit=1").await;
    assert_eq!(page["next_before"], "2");
    assert_eq!(
        get(&client, &base, "/v1/blocks?before=2&limit=1").await["items"][0]["height"],
        "1"
    );
    let mut replacement = Block::candidate(&branch, [4; 32], vec![tx]).unwrap();
    replacement.mine(100_000).unwrap();
    handle
        .import(serde_json::to_vec(&replacement).unwrap())
        .await
        .unwrap();
    let result = get(&client, &base, &tx_path).await;
    assert_eq!(result["block"], hex::encode(replacement.id()));
    assert_eq!(result["confirmations"], "1");
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn http_rejects_invalid_requests_and_limits_origins_and_bodies() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let base = format!("http://{}", server.address);
    let client = reqwest::Client::new();
    for (path, code) in [
        ("/v1/blocks?limit=21", 400),
        ("/v1/accounts/nothex", 400),
        ("/v1/blocks/0", 404),
        ("/v1/blocks?extra=1", 400),
    ] {
        assert_eq!(
            client
                .get(format!("{base}{path}"))
                .send()
                .await
                .unwrap()
                .status(),
            code
        );
    }
    assert_eq!(
        client
            .get(format!("{base}/v1/status"))
            .header("Origin", "https://example.com")
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    let allowed = client
        .get(format!("{base}/v1/status"))
        .header("Origin", "http://localhost:3000")
        .send()
        .await
        .unwrap();
    assert_eq!(
        allowed.headers()["access-control-allow-origin"],
        "http://localhost:3000"
    );
    let preflight = client
        .request(reqwest::Method::OPTIONS, format!("{base}/v1/transactions"))
        .header("Origin", "http://localhost:3000")
        .header("Access-Control-Request-Method", "POST")
        .header("Access-Control-Request-Headers", "content-type")
        .send()
        .await
        .unwrap();
    assert!(preflight.status().is_success());
    let mut payload = serde_json::to_value(SignedTransaction::from(&transfer())).unwrap();
    payload["signature"] = json!("00".repeat(64));
    assert_eq!(
        client
            .post(format!("{base}/v1/transactions"))
            .json(&payload)
            .send()
            .await
            .unwrap()
            .status(),
        422
    );
    payload["amount"] = json!("18446744073709551616");
    assert_eq!(
        client
            .post(format!("{base}/v1/transactions"))
            .json(&payload)
            .send()
            .await
            .unwrap()
            .status(),
        400
    );
    assert_eq!(
        client
            .post(format!("{base}/v1/transactions"))
            .header("Content-Type", "application/json")
            .body(" ".repeat(4097))
            .send()
            .await
            .unwrap()
            .status(),
        413
    );
    let tx = SignedTransaction::from(&transfer());
    assert_eq!(
        client
            .post(format!("{base}/v1/transactions"))
            .json(&tx)
            .send()
            .await
            .unwrap()
            .status(),
        202
    );
    assert_eq!(
        client
            .post(format!("{base}/v1/transactions"))
            .json(&tx)
            .send()
            .await
            .unwrap()
            .status(),
        422
    );
    assert_eq!(handle.status().await.unwrap().pending, 1);
    assert!(api::start(
        handle.clone(),
        ApiConfig {
            listen: server.address,
            allowed_origins: vec![]
        },
        &cfg.genesis
    )
    .await
    .is_err());
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[test]
fn api_config_rejects_public_bind_and_wildcard_origins() {
    assert!(ApiConfig {
        listen: "0.0.0.0:42001".parse().unwrap(),
        allowed_origins: vec![]
    }
    .validate()
    .is_err());
    for origin in [
        "*",
        "null",
        "http://localhost:3000/",
        "http://localhost:3000/path",
    ] {
        let mut cfg = api_config();
        cfg.allowed_origins = vec![origin.into()];
        assert!(cfg.validate().is_err());
    }
}
#[test]
fn cli_api_stops_with_node_and_reports_bind_failure() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    cfg.run_for_ms = Some(100);
    cfg.api = Some(api_config());
    let path = dir.path().join("node.json");
    std::fs::write(&path, serde_json::to_vec(&cfg).unwrap()).unwrap();
    let result = std::process::Command::new(env!("CARGO_BIN_EXE_rubik-node"))
        .arg("run")
        .arg(&path)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(String::from_utf8_lossy(&result.stderr).contains("api_started"));
    let output: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(output["height"], 0);
    let occupied = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    cfg.api.as_mut().unwrap().listen = occupied.local_addr().unwrap();
    std::fs::write(&path, serde_json::to_vec(&cfg).unwrap()).unwrap();
    let result = std::process::Command::new(env!("CARGO_BIN_EXE_rubik-node"))
        .arg("run")
        .arg(&path)
        .output()
        .unwrap();
    assert!(!result.status.success());
    // Failure must release the actor/database, so a subsequent process can open it.
    cfg.api = None;
    std::fs::write(&path, serde_json::to_vec(&cfg).unwrap()).unwrap();
    assert!(std::process::Command::new(env!("CARGO_BIN_EXE_rubik-node"))
        .arg("run")
        .arg(&path)
        .output()
        .unwrap()
        .status
        .success());
}
