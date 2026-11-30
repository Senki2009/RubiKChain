use rubik_core::Transaction;
use rubik_wallet::{client::NodeClient, KeyFile, SignedTransfer};
use serde_json::Value;

const PASSWORD: &[u8] = b"test-only passphrase for CI";

#[test]
fn cli_creation_from_stdin_preserves_password_and_never_overwrites() {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("stdin.rubik-wallet");
    let create = |path: &std::path::Path, password: &[u8]| {
        let mut child = Command::new(env!("CARGO_BIN_EXE_rubik-wallet"))
            .arg("create")
            .arg(path)
            .arg("--password-stdin")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(password).unwrap();
        child.wait_with_output().unwrap()
    };
    let password = b"test-only exact password with newline\n";
    let output = create(&file, password);
    assert!(output.status.success());
    let wallet = KeyFile::load(&file).unwrap();
    assert!(wallet.unlock(password).is_ok());
    assert!(wallet
        .unlock(b"test-only exact password with newline")
        .is_err());
    assert_eq!(
        String::from_utf8(output.stdout).unwrap().trim(),
        hex::encode(wallet.public_address().unwrap())
    );
    let original = std::fs::read(&file).unwrap();
    let existing = Command::new(env!("CARGO_BIN_EXE_rubik-wallet"))
        .arg("create")
        .arg(&file)
        .arg("--password-stdin")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!existing.status.success());
    assert_eq!(std::fs::read(&file).unwrap(), original);
    for (name, input) in [
        ("short", b"short".as_slice()),
        ("long", &[b'a'; 1025]),
        ("invalid", &[0xff; 12]),
    ] {
        let path = dir.path().join(name);
        assert!(!create(&path, input).status.success());
        assert!(!path.exists());
    }
}

#[test]
fn unsigned_requests_validate_context_and_sign_only_with_expected_wallet() {
    let key = ed25519_dalek::SigningKey::from_bytes(&[1; 32]);
    let mut request = rubik_wallet::TransferRequest {
        format: "rubik-transfer-request-v1".into(),
        genesis: "ab".repeat(32),
        chain_id: "2026110301".into(),
        sender: hex::encode(key.verifying_key().to_bytes()),
        recipient: "bb".repeat(32),
        amount: "123456789".into(),
        fee: "1".into(),
        nonce: "0".into(),
    };
    let signed = request.sign(&key).unwrap();
    assert_eq!(
        signed.transaction().unwrap(),
        Transaction::sign(&key, 2026110301, [0xbb; 32], 123456789, 1, 0)
    );
    assert!(request
        .sign(&ed25519_dalek::SigningKey::from_bytes(&[2; 32]))
        .is_err());
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("request.json");
    std::fs::write(&path, serde_json::to_vec(&request).unwrap()).unwrap();
    assert!(rubik_wallet::TransferRequest::load(&path).is_ok());
    let mut value = serde_json::to_value(&request).unwrap();
    value["private_key"] = serde_json::json!("not allowed");
    std::fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(rubik_wallet::TransferRequest::load(&path).is_err());
    request.amount = u64::MAX.to_string();
    assert!(request.validate().is_err());
    request.amount = "1".into();
    request.fee = "0".into();
    assert!(request.validate().is_err());
    request.fee = "1".into();
    request.genesis = "invalid".into();
    assert!(request.validate().is_err());
}

fn mock_responses(bodies: Vec<(u16, String)>) -> (String, std::thread::JoinHandle<()>) {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    listener.set_nonblocking(true).unwrap();
    let task = std::thread::spawn(move || {
        for (status, body) in bodies {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            let mut stream = loop {
                if let Ok((stream, _)) = listener.accept() {
                    break stream;
                }
                assert!(
                    std::time::Instant::now() < deadline,
                    "client did not make expected request"
                );
                std::thread::sleep(std::time::Duration::from_millis(5));
            };
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .unwrap();
            let mut header = Vec::new();
            while !header.ends_with(b"\r\n\r\n") {
                assert!(header.len() < 8192);
                let mut byte = [0];
                stream.read_exact(&mut byte).unwrap();
                header.push(byte[0]);
            }
            let length = String::from_utf8(header)
                .unwrap()
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            assert!(length < 8192);
            stream.read_exact(&mut vec![0; length]).unwrap();
            let response = format!("HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            // Oversized replies may be cut off by the client's bound.
            let _ = stream.write_all(response.as_bytes());
        }
    });
    (base, task)
}

#[test]
fn client_checks_chain_receipt_identity_and_response_bounds() {
    let key = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
    let transfer = SignedTransfer::from(&Transaction::sign(&key, 42, [8; 32], 10, 1, 0));
    let (base, server) = mock_responses(vec![(200, "{\"chain_id\":\"43\"}".into())]);
    assert!(NodeClient::new(&base)
        .unwrap()
        .send(&transfer)
        .unwrap_err()
        .to_string()
        .contains("chain ID"));
    server.join().unwrap();
    let (base, server) = mock_responses(vec![
        (200, "{\"chain_id\":\"42\"}".into()),
        (
            202,
            format!("{{\"id\":\"{}\",\"status\":\"pending\"}}", "00".repeat(32)),
        ),
    ]);
    assert!(NodeClient::new(&base)
        .unwrap()
        .send(&transfer)
        .unwrap_err()
        .to_string()
        .contains("invalid submission receipt"));
    server.join().unwrap();
    let (base, server) = mock_responses(vec![(200, " ".repeat(65_537))]);
    assert!(NodeClient::new(&base)
        .unwrap()
        .balance(&"00".repeat(32))
        .unwrap_err()
        .to_string()
        .contains("64 KiB"));
    server.join().unwrap();
}

#[test]
fn encrypted_keys_roundtrip_are_random_and_never_overwrite() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("test.rubik-wallet");
    let wallet = KeyFile::generate(PASSWORD).unwrap();
    let key = wallet.unlock(PASSWORD).unwrap();
    wallet.save_new(&file).unwrap();
    assert!(wallet.save_new(&file).is_err());
    let loaded = KeyFile::load(&file).unwrap();
    assert_eq!(
        loaded.unlock(PASSWORD).unwrap().verifying_key(),
        key.verifying_key()
    );
    let raw = std::fs::read_to_string(&file).unwrap();
    assert!(!raw.contains(&hex::encode(key.to_bytes())));
    assert!(!raw.contains(std::str::from_utf8(PASSWORD).unwrap()));
    let another = KeyFile::generate(PASSWORD).unwrap();
    assert_ne!(
        wallet.public_address().unwrap(),
        another.public_address().unwrap()
    );
    let a: Value = serde_json::from_str(&raw).unwrap();
    let b = serde_json::to_value(another).unwrap();
    assert_ne!(a["salt"], b["salt"]);
    assert_ne!(a["nonce"], b["nonce"]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}

#[test]
fn rejects_wrong_password_tampering_unknown_format_and_large_files() {
    let wallet = KeyFile::generate(PASSWORD).unwrap();
    assert!(wallet.unlock(b"wrong test password").is_err());
    let original = serde_json::to_value(&wallet).unwrap();
    for field in ["address", "salt", "nonce", "ciphertext"] {
        let mut value = original.clone();
        let text = value[field].as_str().unwrap();
        value[field] = Value::String(format!(
            "{}{}",
            if &text[..2] == "ff" { "00" } else { "ff" },
            &text[2..]
        ));
        let changed: KeyFile = serde_json::from_value(value).unwrap();
        assert!(changed.unlock(PASSWORD).is_err(), "{field}");
    }
    let mut value = original.clone();
    value["format"] = Value::String("other".into());
    assert!(serde_json::from_value::<KeyFile>(value)
        .unwrap()
        .unlock(PASSWORD)
        .is_err());
    let mut value = original;
    value["memory_kib"] = Value::from(u64::MAX);
    assert!(serde_json::from_value::<KeyFile>(value).is_err());
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("oversized");
    std::fs::write(&path, vec![b' '; 4097]).unwrap();
    assert!(KeyFile::load(&path).is_err());
    assert!(KeyFile::generate(b"short").is_err());
}

#[test]
fn signed_http_file_preserves_integer_precision_and_validates_signature() {
    let key = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
    let tx = Transaction::sign(&key, 42, [8; 32], 9_007_199_254_740_993, 1, 0);
    let mut signed = SignedTransfer::from(&tx);
    assert_eq!(signed.transaction().unwrap(), tx);
    assert_eq!(signed.amount, "9007199254740993");
    signed.amount = "1".into();
    assert!(signed.transaction().is_err());
    for bad in ["-1", "+1", "01", "18446744073709551616"] {
        assert!(rubik_wallet::decimal(bad).is_err());
    }
    assert!(rubik_wallet::address("00").is_err());
}

#[test]
fn client_rejects_unsafe_destinations_without_network_access() {
    for url in [
        "http://example.com",
        "http://127.0.0.1/path",
        "http://user:secret@localhost",
        "file:///tmp/x",
        "http://localhost?token=x",
    ] {
        assert!(NodeClient::new(url).is_err());
    }
    assert!(NodeClient::new("http://127.0.0.1:42001").is_ok());
    assert!(NodeClient::new("http://[::1]:42001").is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn wallet_cli_sends_signed_transfer_and_reports_mining_and_restart() {
    let dir = tempfile::tempdir().unwrap();
    // Only test-generated secrets, never a production wallet.
    let wallet = KeyFile::generate(PASSWORD).unwrap();
    let key = wallet.unlock(PASSWORD).unwrap();
    let account = wallet.public_address().unwrap();
    let path = dir.path().join("wallet.rubik-wallet");
    wallet.save_new(&path).unwrap();
    let cfg = rubik_node::Config {
        mining_backend: Default::default(),
        api: None,
        database: dir.path().join("node.redb").to_string_lossy().into_owned(),
        genesis: rubik_core::Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 42,
            difficulty_bits: 4,
            allocations: vec![(account, 1000)],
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
    };
    let tx = Transaction::sign(&key, 42, [2; 32], 10, 1, 0);
    let transfer = dir.path().join("signed.json");
    rubik_wallet::write_new(
        &transfer,
        &serde_json::to_vec(&SignedTransfer::from(&tx)).unwrap(),
    )
    .unwrap();
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = rubik_node::api::start(
        handle.clone(),
        rubik_node::api::ApiConfig {
            listen: "127.0.0.1:0".parse().unwrap(),
            allowed_origins: vec![],
        },
        &cfg.genesis,
    )
    .await
    .unwrap();
    let base = format!("http://{}", server.address);
    let command = |args: &[&str]| {
        std::process::Command::new(env!("CARGO_BIN_EXE_rubik-wallet"))
            .args(args)
            .output()
            .unwrap()
    };
    let address = command(&["address", path.to_str().unwrap()]);
    assert!(address.status.success());
    assert_eq!(
        String::from_utf8(address.stdout).unwrap().trim(),
        hex::encode(account)
    );
    assert!(command(&["inspect", transfer.to_str().unwrap()])
        .status
        .success());
    let sent = command(&["send", &base, transfer.to_str().unwrap()]);
    assert!(
        sent.status.success(),
        "{}",
        String::from_utf8_lossy(&sent.stderr)
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&sent.stdout).unwrap()["id"],
        hex::encode(tx.id())
    );
    let pending = command(&["status", &base, &hex::encode(tx.id())]);
    assert_eq!(
        serde_json::from_slice::<Value>(&pending.stdout).unwrap()["status"],
        "pending"
    );
    assert!(!command(&["send", &base, transfer.to_str().unwrap()])
        .status
        .success());
    handle.set_mining(true).await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while handle.status().await.unwrap().height == 0 {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    handle.set_mining(false).await.unwrap();
    let confirmed = command(&["status", &base, &hex::encode(tx.id())]);
    assert!(confirmed.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&confirmed.stdout).unwrap()["status"],
        "confirmed"
    );
    let balance = command(&["balance", &base, &hex::encode([2; 32])]);
    assert_eq!(
        serde_json::from_slice::<Value>(&balance.stdout).unwrap()["balance"],
        "10"
    );
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
    let (handle, task) = rubik_node::start(cfg.clone()).unwrap();
    let server = rubik_node::api::start(
        handle.clone(),
        rubik_node::api::ApiConfig {
            listen: "127.0.0.1:0".parse().unwrap(),
            allowed_origins: vec![],
        },
        &cfg.genesis,
    )
    .await
    .unwrap();
    let result = command(&[
        "status",
        &format!("http://{}", server.address),
        &hex::encode(tx.id()),
    ]);
    assert_eq!(
        serde_json::from_slice::<Value>(&result.stdout).unwrap()["status"],
        "confirmed"
    );
    server.shutdown().await.unwrap();
    handle.shutdown().await.unwrap();
    task.await.unwrap().unwrap();
}
