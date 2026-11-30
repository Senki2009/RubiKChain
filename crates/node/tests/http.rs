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

#[tokio::test]
async fn history_pages_same_block_self_transfer_and_extension() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let base = format!("http://{}", server.address);
    let client = reqwest::Client::new();
    let key = SigningKey::from_bytes(&[1; 32]);
    let address = key.verifying_key().to_bytes();
    let path = format!("/v1/accounts/{}/transactions?limit=1", hex::encode(address));
    assert_eq!(get(&client, &base, &path).await["items"], json!([]));
    let mut ledger = cfg.genesis.ledger().unwrap();
    let txs: Vec<_> = (0..3)
        .map(|nonce| {
            Transaction::sign(
                &key,
                42,
                if nonce == 1 { address } else { [2; 32] },
                10,
                1,
                nonce,
            )
        })
        .collect();
    let mut block = Block::candidate(&ledger, [3; 32], txs.clone()).unwrap();
    block.mine(100_000).unwrap();
    ledger.apply(&block).unwrap();
    handle
        .import(serde_json::to_vec(&block).unwrap())
        .await
        .unwrap();
    let first = get(&client, &base, &path).await;
    assert_eq!(
        first["items"][0]["transaction"]["id"],
        hex::encode(txs[2].id())
    );
    let new_tx = Transaction::sign(&key, 42, [2; 32], 10, 1, 3);
    let mut extension = Block::candidate(&ledger, [3; 32], vec![new_tx.clone()]).unwrap();
    extension.mine(100_000).unwrap();
    handle
        .import(serde_json::to_vec(&extension).unwrap())
        .await
        .unwrap();
    let second = get(
        &client,
        &base,
        &format!("{path}&cursor={}", first["next_cursor"].as_str().unwrap()),
    )
    .await;
    assert_eq!(second["snapshot"], first["snapshot"]);
    assert_eq!(
        second["items"][0]["transaction"]["id"],
        hex::encode(txs[1].id())
    );
    let third = get(
        &client,
        &base,
        &format!("{path}&cursor={}", second["next_cursor"].as_str().unwrap()),
    )
    .await;
    assert_eq!(
        third["items"][0]["transaction"]["id"],
        hex::encode(txs[0].id())
    );
    assert_eq!(third["next_cursor"], Value::Null);
    assert_eq!(
        get(&client, &base, &path).await["items"][0]["transaction"]["id"],
        hex::encode(new_tx.id())
    );
    for suffix in [
        "&limit=0",
        "&cursor=bad",
        "&cursor=0000000000000000000000000000000000000000000000000000000000000000:1:1024",
    ] {
        assert_eq!(
            client
                .get(format!("{base}{path}{suffix}"))
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
    }
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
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
async fn global_feed_includes_unrelated_accounts_and_paginates() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    let other = SigningKey::from_bytes(&[2; 32]);
    cfg.genesis
        .allocations
        .push((other.verifying_key().to_bytes(), 100));
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let base = format!("http://{}", server.address);
    let client = reqwest::Client::new();
    let tx = transfer();
    handle
        .submit(serde_json::to_vec(&tx).unwrap())
        .await
        .unwrap();
    assert_eq!(
        get(&client, &base, "/v1/transactions").await["items"],
        json!([])
    );
    let other_tx = Transaction::sign(&other, 42, [9; 32], 10, 1, 0);
    let mut ledger = cfg.genesis.ledger().unwrap();
    let mut block = Block::candidate(&ledger, [3; 32], vec![tx.clone(), other_tx.clone()]).unwrap();
    block.mine(100_000).unwrap();
    ledger.apply(&block).unwrap();
    handle
        .import(serde_json::to_vec(&block).unwrap())
        .await
        .unwrap();
    let first = get(&client, &base, "/v1/transactions?limit=1").await;
    assert_eq!(first["address"], Value::Null);
    assert_eq!(
        first["items"][0]["transaction"]["id"],
        hex::encode(other_tx.id())
    );
    let mut empty = Block::candidate(&ledger, [3; 32], vec![]).unwrap();
    empty.mine(100_000).unwrap();
    handle
        .import(serde_json::to_vec(&empty).unwrap())
        .await
        .unwrap();
    let next = get(
        &client,
        &base,
        &format!(
            "/v1/transactions?limit=1&cursor={}",
            first["next_cursor"].as_str().unwrap()
        ),
    )
    .await;
    assert_eq!(next["snapshot"], first["snapshot"]);
    assert_eq!(next["items"][0]["transaction"]["id"], hex::encode(tx.id()));
    assert_eq!(next["next_cursor"], Value::Null);
    assert_eq!(
        get(&client, &base, "/v1/transactions").await["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        client
            .get(format!("{base}/v1/transactions?limit=21"))
            .send()
            .await
            .unwrap()
            .status(),
        400
    );
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn mempool_bounds_order_and_volatile_restart() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    cfg.pool_entries = 32;
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let base = format!("http://{}", server.address);
    let client = reqwest::Client::new();
    assert_eq!(get(&client, &base, "/v1/mempool").await["total"], 0);
    for nonce in 0..21 {
        let tx = Transaction::sign(&SigningKey::from_bytes(&[1; 32]), 42, [2; 32], 1, 1, nonce);
        handle
            .submit(serde_json::to_vec(&tx).unwrap())
            .await
            .unwrap();
    }
    let pool = get(&client, &base, "/v1/mempool").await;
    assert_eq!(pool["total"], 21);
    assert_eq!(pool["items"].as_array().unwrap().len(), 20);
    assert_eq!(pool["truncated"], true);
    assert!(pool["bytes"].as_str().unwrap().parse::<u64>().unwrap() > 0);
    for (index, tx) in pool["items"].as_array().unwrap().iter().enumerate() {
        assert_eq!(tx["nonce"], index.to_string());
    }
    assert_eq!(
        get(&client, &base, "/v1/mempool?limit=1").await["items"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    for suffix in ["limit=0", "limit=21", "offset=20", "limit=abc"] {
        assert_eq!(
            client
                .get(format!("{base}/v1/mempool?{suffix}"))
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
    }
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    assert_eq!(
        get(
            &client,
            &format!("http://{}", server.address),
            "/v1/mempool"
        )
        .await["items"],
        json!([])
    );
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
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
    let pool = get(&client, &base, "/v1/mempool").await;
    assert_eq!(pool["total"], 1);
    assert_eq!(pool["items"][0]["id"], hex::encode(tx.id()));
    assert_eq!(
        get(&client, &base, "/v1/transactions").await["items"],
        json!([])
    );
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
    assert_eq!(get(&client, &base, "/v1/mempool").await["total"], 0);
    let account = get(
        &client,
        &base,
        &format!("/v1/accounts/{}", hex::encode([2; 32])),
    )
    .await;
    assert_eq!(account["balance"], "10");
    let history_path = format!("/v1/accounts/{}/transactions", hex::encode([2; 32]));
    let history = get(&client, &base, &history_path).await;
    assert_eq!(
        history["items"][0]["transaction"]["id"],
        hex::encode(tx.id())
    );
    assert_eq!(history["next_cursor"], Value::Null);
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
        get(
            &client,
            &format!("http://{}", server.address),
            &history_path
        )
        .await["items"][0]["transaction"]["id"],
        hex::encode(tx.id())
    );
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
    let history_path = format!("/v1/accounts/{}/transactions", hex::encode([2; 32]));
    assert_eq!(get(&client, &base, &history_path).await["items"], json!([]));
    assert_eq!(
        get(&client, &base, "/v1/mempool").await["items"][0]["id"],
        hex::encode(tx.id())
    );
    assert_eq!(
        client
            .get(format!(
                "{base}{history_path}?cursor={}:1:0",
                hex::encode(original.id())
            ))
            .send()
            .await
            .unwrap()
            .status(),
        409
    );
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
    let feed = get(&client, &base, "/v1/transactions").await;
    assert_eq!(feed["items"].as_array().unwrap().len(), 1);
    assert_eq!(feed["items"][0]["block"], hex::encode(replacement.id()));
    assert_eq!(
        client
            .get(format!(
                "{base}/v1/transactions?cursor={}:1:0",
                hex::encode(original.id())
            ))
            .send()
            .await
            .unwrap()
            .status(),
        409
    );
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

#[tokio::test]
async fn mining_control_requires_capability_and_stops_work() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let token = "ab".repeat(32);
    let server = api::start_with_control(
        handle.clone(),
        api_config(),
        &cfg.genesis,
        Some(token.clone()),
    )
    .await
    .unwrap();
    let url = format!("http://{}/v1/mining", server.address);
    let client = reqwest::Client::new();
    assert_eq!(client.get(&url).send().await.unwrap().status(), 401);
    assert_eq!(
        client
            .post(&url)
            .bearer_auth("wrong")
            .json(&json!({"enabled":true}))
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    assert_eq!(
        client
            .post(&url)
            .bearer_auth(&token)
            .json(&json!({"enabled":"true"}))
            .send()
            .await
            .unwrap()
            .status(),
        422
    );
    assert_eq!(handle.status().await.unwrap().height, 0);
    for invalid in [
        json!({}),
        json!({"tick_ms":9}),
        json!({"hashes_per_tick":4097}),
        json!({"enabled":true,"tick_ms":0}),
    ] {
        assert_eq!(
            client
                .post(&url)
                .bearer_auth(&token)
                .json(&invalid)
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
    }
    let settings: Value = client
        .post(&url)
        .bearer_auth(&token)
        .json(&json!({"tick_ms":20,"hashes_per_tick":128}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(settings["tick_ms"], 20);
    assert_eq!(settings["hashes_per_tick"], 128);
    assert_eq!(settings["enabled"], false);
    assert_eq!(settings["telemetry"]["attempts"], "0");
    assert_eq!(settings["telemetry"]["enabled_ms"], "0");
    assert!(settings["telemetry"]["average_hps"].is_null());
    let start: Value = client
        .post(&url)
        .bearer_auth(&token)
        .json(&json!({"enabled":true}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(start["enabled"], true);
    timeout(Duration::from_secs(5), async {
        while handle.status().await.unwrap().height == 0 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    for _ in 0..2 {
        let stop: Value = client
            .post(&url)
            .bearer_auth(&token)
            .json(&json!({"enabled":false}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(stop["enabled"], false);
        assert_eq!(stop["miner"], hex::encode(cfg.miner));
    }
    let height = handle.status().await.unwrap().height;
    let before: Value = client
        .get(&url)
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(before["telemetry"]["blocks_found"], height.to_string());
    assert!(
        before["telemetry"]["attempts"]
            .as_str()
            .unwrap()
            .parse::<u128>()
            .unwrap()
            >= u128::from(height)
    );
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert_eq!(handle.status().await.unwrap().height, height);
    let after: Value = client
        .get(&url)
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    for field in ["attempts", "blocks_found", "enabled_ms", "average_hps"] {
        assert_eq!(before["telemetry"][field], after["telemetry"][field]);
    }
    assert!(
        after["telemetry"]["uptime_ms"]
            .as_str()
            .unwrap()
            .parse::<u128>()
            .unwrap()
            > before["telemetry"]["uptime_ms"]
                .as_str()
                .unwrap()
                .parse::<u128>()
                .unwrap()
    );
    server.shutdown().await.unwrap();
    let disabled = api::start_with_control(handle.clone(), api_config(), &cfg.genesis, None)
        .await
        .unwrap();
    assert_eq!(
        client
            .post(format!("http://{}/v1/mining", disabled.address))
            .bearer_auth(&token)
            .json(&json!({"enabled":true}))
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    disabled.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn rubikcoin_api_exposes_atomic_units_and_locked_rewards() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    cfg.genesis.monetary_policy = Some(rubik_core::monetary::MonetaryPolicy::RubikCoinV1);
    cfg.genesis.allocations.clear();
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let base = format!("http://{}", server.address);
    let client = reqwest::Client::new();
    let mut ledger = cfg.genesis.ledger().unwrap();
    let mut block = Block::candidate(&ledger, cfg.miner, vec![]).unwrap();
    block.mine(10000).unwrap();
    ledger.apply(&block).unwrap();
    handle
        .import(serde_json::to_vec(&block).unwrap())
        .await
        .unwrap();
    let money = get(&client, &base, "/v1/monetary").await;
    assert_eq!(money["asset"], "RubikCoin");
    assert_eq!(money["minted"], "1000000000");
    assert_eq!(money["max_supply"], "4200000000000000");
    assert_eq!(money["locked"], "1000000000");
    let account = get(
        &client,
        &base,
        &format!("/v1/accounts/{}", hex::encode(cfg.miner)),
    )
    .await;
    assert_eq!(account["balance"], "0");
    assert_eq!(account["locked_rewards"], "1000000000");
    assert_eq!(
        get(&client, &base, "/v1/status").await["state_root"],
        hex::encode(ledger.state_root())
    );
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn timed_node_checks_future_blocks_and_mines_with_current_clock() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    cfg.genesis.timing = Some(rubik_core::timing::TimingConfig {
        genesis_time: now - 3600,
    });
    let mut ledger = cfg.genesis.ledger().unwrap();
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start(handle.clone(), api_config(), &cfg.genesis)
        .await
        .unwrap();
    let base = format!("http://{}", server.address);
    let client = reqwest::Client::new();
    for h in 1..=60 {
        let mut block =
            Block::candidate_at(&ledger, cfg.miner, vec![], Some(now - 3600 + h * 60)).unwrap();
        block.mine(10000).unwrap();
        ledger.apply(&block).unwrap();
        handle
            .import(serde_json::to_vec(&block).unwrap())
            .await
            .unwrap();
    }
    let mut future = Block::candidate_at(&ledger, cfg.miner, vec![], Some(now + 3600)).unwrap();
    future.mine(10000).unwrap();
    assert!(handle
        .import(serde_json::to_vec(&future).unwrap())
        .await
        .is_err());
    assert_eq!(handle.status().await.unwrap().height, 60);
    let status = get(&client, &base, "/v1/status").await;
    assert_eq!(status["difficulty_policy"], "epoch_60_v1");
    assert_eq!(status["next_target"], hex::encode(ledger.target().unwrap()));
    assert_eq!(
        get(&client, &base, "/v1/blocks/60").await["timestamp"],
        now.to_string()
    );
    handle.set_mining(true).await.unwrap();
    timeout(Duration::from_secs(5), async {
        while handle.status().await.unwrap().height < 61 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    handle.set_mining(false).await.unwrap();
    assert!(handle.status().await.unwrap().last_timestamp.unwrap() > now);
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}
