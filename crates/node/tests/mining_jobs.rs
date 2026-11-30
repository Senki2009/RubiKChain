use rubik_core::{crypto::hash, Block, Genesis};
use rubik_node::{
    api::{self, ApiConfig},
    Config, MiningBackend,
};
use serde_json::{json, Value};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

async fn ready_job(client: &reqwest::Client, base: &str, token: &str) -> Value {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let response = client
                .post(format!("{base}/jobs"))
                .bearer_auth(token)
                .json(&json!({}))
                .send()
                .await
                .unwrap();
            if response.status() == 200 {
                return response.json().await.unwrap();
            }
            assert_eq!(response.status(), 409);
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap()
}

fn job_block(job: &Value, ledger: &rubik_core::Ledger, miner: [u8; 32]) -> Block {
    let bytes = hex::decode(job["header_hex"].as_str().unwrap()).unwrap();
    assert_eq!(bytes.len(), 220);
    assert_eq!(job["nonce_offset"], 204);
    let timestamp = u64::from_le_bytes(bytes[212..220].try_into().unwrap());
    let mut block = Block::candidate_at(ledger, miner, vec![], Some(timestamp)).unwrap();
    block.header.nonce = nonce(job, true).parse().unwrap();
    assert_eq!(hex::encode(block.header.target), job["target"]);
    block
}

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

#[tokio::test]
async fn timed_worker_races_use_old_target_at_boundary_then_retarget_and_restart() {
    // History is deliberately fast or slow; live job timestamps still use the real clock.
    for (span, scale_numerator, scale_denominator) in [(120, 1, 4), (20_000, 4, 1)] {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = config(dir.path());
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let genesis_time = now - span;
        cfg.genesis.timing = Some(rubik_core::timing::TimingConfig { genesis_time });
        let mut ledger = cfg.genesis.ledger().unwrap();
        {
            let mut store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
            for height in 1..60 {
                let mut block =
                    Block::candidate_at(&ledger, cfg.miner, vec![], Some(genesis_time + height))
                        .unwrap();
                block.mine(100_000).unwrap();
                ledger.apply(&block).unwrap();
                store.append(&block).unwrap();
            }
        }
        let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
        let token = "b".repeat(64);
        let api_cfg = ApiConfig {
            listen: "127.0.0.1:0".parse().unwrap(),
            allowed_origins: vec![],
        };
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
        let (a, b, c, d) = tokio::join!(
            ready_job(&client, &base, &token),
            ready_job(&client, &base, &token),
            ready_job(&client, &base, &token),
            ready_job(&client, &base, &token)
        );
        let jobs = [a, b, c, d];
        let blocks: Vec<_> = jobs
            .iter()
            .map(|job| {
                assert_eq!(job["height"], "60");
                assert_eq!(job["target"], hex::encode(ledger.target().unwrap()));
                job_block(job, &ledger, cfg.miner)
            })
            .collect();
        let submit = |index: usize| {
            client.post(format!("{base}/solutions"))
            .bearer_auth(&token).json(&json!({"job_id": jobs[index]["job_id"], "nonce": blocks[index].header.nonce.to_string()})).send()
        };
        let (a, b, c, d) = tokio::join!(submit(0), submit(1), submit(2), submit(3));
        let mut winner = None;
        for (index, response) in [a, b, c, d].into_iter().enumerate() {
            let response = response.unwrap();
            if response.status() == 200 {
                assert!(
                    winner.replace(index).is_none(),
                    "More than one sibling accepted"
                );
                let receipt: Value = response.json().await.unwrap();
                assert_eq!(receipt["block_id"], hex::encode(blocks[index].id()));
            } else {
                assert_eq!(response.status(), 409);
            }
        }
        ledger.apply(&blocks[winner.unwrap()]).unwrap();
        let q = (1u64 << 60) * scale_numerator / scale_denominator;
        let mut expected_target = [255u8; 32];
        expected_target[..8].copy_from_slice(&(q - 1).to_be_bytes());
        let state = handle.status().await.unwrap();
        assert_eq!(state.height, 60);
        assert_eq!(state.chainwork, 60 * 16); // Boundary work uses the old target.
        assert_eq!(state.next_target, expected_target);
        assert_eq!(state.next_work, (1u128 << 64) / u128::from(q));
        for job in &jobs {
            assert_eq!(
                client
                    .get(format!("{base}/jobs/{}", job["job_id"].as_str().unwrap()))
                    .bearer_auth(&token)
                    .send()
                    .await
                    .unwrap()
                    .status(),
                409
            );
        }
        let next = ready_job(&client, &base, &token).await;
        assert_eq!(next["height"], "61");
        assert_eq!(next["target"], hex::encode(expected_target));
        let next_block = job_block(&next, &ledger, cfg.miner);
        // Even a valid proof for the old target cannot extend the retargeted parent.
        let mut wrong = next_block.clone();
        wrong.header.target = cfg.genesis.ledger().unwrap().target().unwrap();
        wrong.header.nonce = 0;
        wrong.mine(100_000).unwrap();
        assert!(handle
            .import(serde_json::to_vec(&wrong).unwrap())
            .await
            .is_err());
        assert_eq!(handle.status().await.unwrap().tip, ledger.tip);
        assert_eq!(
            client
                .post(format!("{base}/solutions"))
                .bearer_auth(&token)
                .json(&json!({"job_id":next["job_id"],"nonce":next_block.header.nonce.to_string()}))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        ledger.apply(&next_block).unwrap();
        assert_eq!(ledger.chainwork, 60 * 16 + (1u128 << 64) / u128::from(q));
        let outstanding = ready_job(&client, &base, &token).await;
        server.shutdown().await.unwrap();
        handle.shutdown().await.unwrap();
        task.await.unwrap().unwrap();

        let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
        let server =
            api::start_with_control(handle.clone(), api_cfg, &cfg.genesis, Some(token.clone()))
                .await
                .unwrap();
        let base = format!("http://{}/v1/mining", server.address);
        let restored = handle.status().await.unwrap();
        assert_eq!(restored.tip, ledger.tip);
        assert_eq!(restored.next_target, expected_target);
        assert_eq!(restored.chainwork, ledger.chainwork);
        assert_eq!(
            client
                .get(format!(
                    "{base}/jobs/{}",
                    outstanding["job_id"].as_str().unwrap()
                ))
                .bearer_auth(&token)
                .send()
                .await
                .unwrap()
                .status(),
            409
        );
        let fresh = ready_job(&client, &base, &token).await;
        assert_eq!(fresh["target"], hex::encode(expected_target));
        assert_ne!(fresh["job_id"], outstanding["job_id"]);
        server.shutdown().await.unwrap();
        handle.shutdown().await.unwrap();
        task.await.unwrap().unwrap();
    }
}

#[tokio::test]
async fn timed_worker_job_is_revoked_by_shorter_heavier_branch_and_uses_its_target() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    cfg.genesis.timing = Some(rubik_core::timing::TimingConfig { genesis_time: 1000 });
    let mut slow = cfg.genesis.ledger().unwrap();
    {
        let mut store = rubik_storage::ChainStore::open(&cfg.database, &cfg.genesis).unwrap();
        for height in 1..=70 {
            let mut block =
                Block::candidate_at(&slow, [4; 32], vec![], Some(1000 + height * 120)).unwrap();
            block.mine(100_000).unwrap();
            slow.apply(&block).unwrap();
            store.append(&block).unwrap();
        }
    }
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let token = "c".repeat(64);
    let server = api::start_with_control(
        handle.clone(),
        ApiConfig {
            listen: "127.0.0.1:0".parse().unwrap(),
            allowed_origins: vec![],
        },
        &cfg.genesis,
        Some(token.clone()),
    )
    .await
    .unwrap();
    let base = format!("http://{}/v1/mining", server.address);
    let client = reqwest::Client::new();
    let old = ready_job(&client, &base, &token).await;
    assert_eq!(old["height"], "71");
    assert_eq!(old["target"], hex::encode(slow.target().unwrap()));
    let mut fast = cfg.genesis.ledger().unwrap();
    for height in 1..=65 {
        let mut block =
            Block::candidate_at(&fast, [5; 32], vec![], Some(1000 + height * 30)).unwrap();
        block.mine(100_000).unwrap();
        fast.apply(&block).unwrap();
        handle
            .import(serde_json::to_vec(&block).unwrap())
            .await
            .unwrap();
    }
    assert!(fast.height < slow.height && fast.chainwork > slow.chainwork);
    assert_eq!(handle.status().await.unwrap().tip, fast.tip);
    assert_eq!(
        client
            .post(format!("{base}/solutions"))
            .bearer_auth(&token)
            .json(&json!({"job_id":old["job_id"],"nonce":nonce(&old,true)}))
            .send()
            .await
            .unwrap()
            .status(),
        409
    );
    let fresh = ready_job(&client, &base, &token).await;
    assert_eq!(fresh["height"], "66");
    assert_eq!(fresh["parent"], hex::encode(fast.tip));
    assert_eq!(fresh["target"], hex::encode(fast.target().unwrap()));
    assert_ne!(fresh["target"], old["target"]);
    let block = job_block(&fresh, &fast, cfg.miner);
    assert_eq!(
        client
            .post(format!("{base}/solutions"))
            .bearer_auth(&token)
            .json(&json!({"job_id":fresh["job_id"],"nonce":block.header.nonce.to_string()}))
            .send()
            .await
            .unwrap()
            .status(),
        200
    );
    fast.apply(&block).unwrap();
    assert_eq!(handle.status().await.unwrap().tip, fast.tip);
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn external_jobs_wait_for_future_parent_even_after_stop_start() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path());
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();
    cfg.genesis.timing = Some(rubik_core::timing::TimingConfig {
        genesis_time: now - 2,
    });
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let token = "d".repeat(64);
    let server = api::start_with_control(
        handle.clone(),
        ApiConfig {
            listen: "127.0.0.1:0".parse().unwrap(),
            allowed_origins: vec![],
        },
        &cfg.genesis,
        Some(token.clone()),
    )
    .await
    .unwrap();
    let base = format!("http://{}/v1/mining", server.address);
    let client = reqwest::Client::new();
    let old = ready_job(&client, &base, &token).await;
    // Admissible peer time can be ahead of the local miner's wall clock.
    let mut block = Block::candidate_at(
        &cfg.genesis.ledger().unwrap(),
        [6; 32],
        vec![],
        Some(now + 60),
    )
    .unwrap();
    block.mine(100_000).unwrap();
    handle
        .import(serde_json::to_vec(&block).unwrap())
        .await
        .unwrap();
    for restart_mining in [false, true] {
        if restart_mining {
            handle.set_mining(false).await.unwrap();
            handle.set_mining(true).await.unwrap();
        }
        let response = client
            .post(format!("{base}/jobs"))
            .bearer_auth(&token)
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 409);
        assert_eq!(handle.status().await.unwrap().tip, block.id());
        assert_eq!(
            handle.status().await.unwrap().last_timestamp,
            Some(now + 60)
        );
    }
    assert_eq!(
        client
            .post(format!("{base}/solutions"))
            .bearer_auth(&token)
            .json(&json!({"job_id":old["job_id"],"nonce":nonce(&old,true)}))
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
