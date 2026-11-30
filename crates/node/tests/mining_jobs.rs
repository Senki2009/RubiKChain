use rubik_core::{crypto::hash, Block, Genesis};
use rubik_node::{
    api::{self, ApiConfig},
    Config, MiningBackend,
};
use serde_json::{json, Value};

fn config(path: &std::path::Path) -> Config {
    Config {
        api: None,
        database: path.join("work.redb").to_string_lossy().into_owned(),
        genesis: Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 91,
            difficulty_bits: 4,
            allocations: vec![],
        },
        miner: [3; 32],
        mining: true,
        mining_backend: MiningBackend::External,
        tick_ms: 10,
        hashes_per_tick: 4096,
        pool_entries: 10,
        pool_bytes: 100_000,
        queue_capacity: 16,
        stop_after_blocks: None,
        run_for_ms: None,
        network: None,
    }
}
fn nonce(job: &Value, valid: bool) -> String {
    let mut bytes = hex::decode(job["header_hex"].as_str().unwrap()).unwrap();
    let offset = job["nonce_offset"].as_u64().unwrap() as usize;
    let target: [u8; 32] = hex::decode(job["target"].as_str().unwrap())
        .unwrap()
        .try_into()
        .unwrap();
    let start: u64 = job["nonce_start"].as_str().unwrap().parse().unwrap();
    let end: u64 = job["nonce_end"].as_str().unwrap().parse().unwrap();
    for n in start..=end {
        bytes[offset..offset + 8].copy_from_slice(&n.to_le_bytes());
        if (hash(&[&bytes]) <= target) == valid {
            return n.to_string();
        }
    }
    panic!("fixture has no matching nonce");
}

#[tokio::test]
async fn external_jobs_auth_bounds_proofs_stop_tip_change_and_restart() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let token = "a".repeat(64);
    let api_cfg = ApiConfig {
        listen: "127.0.0.1:0".parse().unwrap(),
        allowed_origins: vec![],
    };
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = api::start_with_control(
        handle.clone(),
        api_cfg.clone(),
        &cfg.genesis,
        Some(token.clone()),
    )
    .await
    .unwrap();
    let base = format!("http://{}/v1/mining", server.address);
    let client = reqwest::Client::new();
    for (method, path, body) in [
        ("POST", "/jobs", json!({})),
        (
            "GET",
            "/jobs/0000000000000000000000000000000000000000000000000000000000000000",
            json!({}),
        ),
        (
            "DELETE",
            "/jobs/0000000000000000000000000000000000000000000000000000000000000000",
            json!({}),
        ),
        (
            "POST",
            "/solutions",
            json!({"job_id":"0".repeat(64),"nonce":"0"}),
        ),
    ] {
        assert_eq!(
            client
                .request(method.parse().unwrap(), format!("{base}{path}"))
                .json(&body)
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
    }
    let issue = || {
        client
            .post(format!("{base}/jobs"))
            .bearer_auth(&token)
            .json(&json!({}))
    };
    assert_eq!(
        issue()
            .header("Origin", "https://example.invalid")
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    assert_eq!(
        client
            .post(format!("{base}/jobs"))
            .bearer_auth(&token)
            .json(&json!({"miner":"0".repeat(64)}))
            .send()
            .await
            .unwrap()
            .status(),
        422
    );
    let first: Value = issue().send().await.unwrap().json().await.unwrap();
    let second: Value = issue().send().await.unwrap().json().await.unwrap();
    assert_eq!(first["nonce_start"], "0");
    assert_eq!(first["nonce_end"], "65535");
    assert_eq!(second["nonce_start"], "65536");
    assert_eq!(first["miner"], hex::encode(cfg.miner));
    for _ in 0..2 {
        assert_eq!(issue().send().await.unwrap().status(), 200);
    }
    assert_eq!(issue().send().await.unwrap().status(), 429);
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    assert_eq!(handle.status().await.unwrap().height, 0); // Built-in CPU is disabled.
    let submit = |n: Value| {
        client
            .post(format!("{base}/solutions"))
            .bearer_auth(&token)
            .json(&json!({"job_id": first["job_id"], "nonce": n}))
    };
    assert_eq!(submit(json!("65536")).send().await.unwrap().status(), 400);
    assert_eq!(
        submit(json!(nonce(&first, false)))
            .send()
            .await
            .unwrap()
            .status(),
        400
    );
    assert_eq!(submit(json!("01")).send().await.unwrap().status(), 400);
    assert_eq!(submit(json!(1)).send().await.unwrap().status(), 422);
    let winning = nonce(&first, true);
    let receipt: Value = submit(json!(winning))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(receipt["accepted"], true);
    assert_eq!(
        receipt["block_id"],
        hex::encode(handle.status().await.unwrap().tip)
    );
    assert_eq!(submit(json!(winning)).send().await.unwrap().status(), 409);
    let check = |id: &Value| {
        client
            .get(format!("{base}/jobs/{}", id.as_str().unwrap()))
            .bearer_auth(&token)
    };
    assert_eq!(check(&second["job_id"]).send().await.unwrap().status(), 409);
    let stopped: Value = issue().send().await.unwrap().json().await.unwrap();
    handle.set_mining(false).await.unwrap();
    assert_eq!(issue().send().await.unwrap().status(), 409);
    handle.set_mining(true).await.unwrap();
    assert_eq!(
        check(&stopped["job_id"]).send().await.unwrap().status(),
        409
    );
    let cancel: Value = issue().send().await.unwrap().json().await.unwrap();
    assert_eq!(
        client
            .delete(format!(
                "{base}/jobs/{}",
                cancel["job_id"].as_str().unwrap()
            ))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap()
            .status(),
        200
    );
    assert_eq!(check(&cancel["job_id"]).send().await.unwrap().status(), 409);
    let old: Value = issue().send().await.unwrap().json().await.unwrap();
    // A heavier competing branch imported through the regular consensus path cancels work.
    let mut ledger = cfg.genesis.ledger().unwrap();
    for _ in 0..2 {
        let mut block = Block::candidate(&ledger, [4; 32], vec![]).unwrap();
        block.mine(100_000).unwrap();
        ledger.apply(&block).unwrap();
        handle
            .import(serde_json::to_vec(&block).unwrap())
            .await
            .unwrap();
    }
    assert_eq!(check(&old["job_id"]).send().await.unwrap().status(), 409);
    let restart_job: Value = issue().send().await.unwrap().json().await.unwrap();
    let state: Value = client
        .get(&base)
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(state["external_blocks_accepted"], "1");
    assert_eq!(state["telemetry"]["attempts"], "0");
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server =
        api::start_with_control(handle.clone(), api_cfg, &cfg.genesis, Some(token.clone()))
            .await
            .unwrap();
    assert_eq!(
        client
            .get(format!(
                "http://{}/v1/mining/jobs/{}",
                server.address,
                restart_job["job_id"].as_str().unwrap()
            ))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap()
            .status(),
        409
    );
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}
