//! Node CLI. Demo commands use public fixture keys; init-node takes an explicit spec.
mod deployment;
use ed25519_dalek::SigningKey;
use rubik_core::{Block, Genesis, Transaction};
use rubik_storage::ChainStore;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    tracing_subscriber::fmt()
        .json()
        .with_writer(std::io::stderr)
        .init();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|s| s == "init-node") && args.len() == 3 {
        return deployment::init(&args[1], &args[2]);
    }
    if args.first().is_some_and(|s| s == "check-config") && args.len() == 2 {
        return deployment::check(&args[1]);
    }
    if args.first().is_some_and(|s| s == "init-testnet") && args.len() == 2 {
        return init_testnet(&args[1]);
    }
    if args.first().is_some_and(|s| s == "init-demo") && args.len() == 2 {
        return init_config(&args[1]);
    }
    if args.first().is_some_and(|s| s == "run") && args.len() >= 2 {
        return run(&args[1], &args[2..]).await;
    }
    if args.len() != 2 || args[0] != "demo" {
        return Err("usage: rubik-node demo <database.redb> | init-demo <config.json> | init-testnet <new-directory> | init-node <spec.json> <new-directory> | check-config <config.json> | run <config.json> [signed-transfer.json ...]".into());
    }
    let alice = SigningKey::from_bytes(&[1; 32]);
    let bob = SigningKey::from_bytes(&[2; 32]).verifying_key().to_bytes();
    let miner = SigningKey::from_bytes(&[3; 32]);
    let address = alice.verifying_key().to_bytes();
    let genesis = Genesis {
        timing: None,
        monetary_policy: None,
        chain_id: 2026103102,
        difficulty_bits: 8,
        allocations: vec![(address, 1_000_000)],
    };
    let mut store = ChainStore::open(&args[1], &genesis)?;
    let nonce = store.ledger().state.0[&address].nonce;
    let tx = Transaction::sign(&alice, genesis.chain_id, bob, 100, 1, nonce);
    let mut block = Block::candidate(store.ledger(), miner.verifying_key().to_bytes(), vec![tx])?;
    block.mine(1_000_000)?;
    store.append(&block)?;
    println!("RubiKChain PoW LOCAL DEMO - publicly known test keys, no real assets");
    println!(
        "height={} block={} chainwork={} nonce={}",
        store.ledger().height,
        hex::encode(store.ledger().tip),
        store.ledger().chainwork,
        block.header.nonce
    );
    println!(
        "alice={} bob={} miner={}",
        store.ledger().state.0[&address].balance,
        store.ledger().state.0[&bob].balance,
        store.ledger().state.0[&miner.verifying_key().to_bytes()].balance
    );
    Ok(())
}

fn read_bounded(path: &str, max: u64) -> Result<Vec<u8>, Box<dyn std::error::Error + Send + Sync>> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(max + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err("file exceeds size limit".into());
    }
    Ok(bytes)
}

fn init_config(path: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use std::io::Write;
    let config = demo_config();
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(&serde_json::to_vec_pretty(&config)?)?;
    println!("RubiKChain local fixture configuration created; stops after 2 mined blocks.");
    Ok(())
}

async fn run(
    path: &str,
    transfers: &[String],
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    if transfers.len() > 128 {
        return Err("at most 128 startup transfer files".into());
    }
    let mut config: rubik_node::Config = serde_json::from_slice(&read_bounded(path, 65_536)?)?;
    if std::path::Path::new(&config.database).is_relative() {
        config.database = std::path::Path::new(path)
            .parent()
            .unwrap_or(std::path::Path::new("."))
            .join(&config.database)
            .to_string_lossy()
            .into_owned();
    }
    let payloads: Vec<_> = transfers
        .iter()
        .map(|p| read_bounded(p, 4096))
        .collect::<Result<_, _>>()?;
    let api_config = config.api.clone();
    let genesis = config.genesis.clone();
    let (handle, mut task) = rubik_node::start(config)?;
    for bytes in payloads {
        if let Err(error) = handle.submit(bytes).await {
            let _ = handle.shutdown().await;
            let _ = task.await;
            return Err(error.into());
        }
    }
    let server = if let Some(api) = api_config {
        match rubik_node::api::start(handle.clone(), api, &genesis).await {
            Ok(server) => Some(server),
            Err(error) => {
                let _ = handle.shutdown().await;
                let _ = task.await;
                return Err(error.into());
            }
        }
    } else {
        None
    };
    let status = tokio::select! {
        result = &mut task => result??,
        signal = tokio::signal::ctrl_c() => {
            signal?;
            // The actor finishes its current bounded step/commit before exiting.
            let _ = handle.shutdown().await;
            task.await??
        }
    };
    if let Some(server) = server {
        server.shutdown().await?;
    }
    println!("{}", serde_json::to_string(&status)?);
    Ok(())
}

fn demo_config() -> rubik_node::Config {
    let alice = SigningKey::from_bytes(&[1; 32]).verifying_key().to_bytes();
    rubik_node::Config {
        api: None,
        database: "rubik-node.redb".into(),
        genesis: Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 2026103102,
            difficulty_bits: 8,
            allocations: vec![(alice, 1_000_000)],
        },
        miner: SigningKey::from_bytes(&[3; 32]).verifying_key().to_bytes(),
        mining: true,
        mining_backend: Default::default(),
        tick_ms: 100,
        hashes_per_tick: 256,
        pool_entries: 1024,
        pool_bytes: 1_048_576,
        queue_capacity: 32,
        stop_after_blocks: Some(2),
        network: None,
        run_for_ms: None,
    }
}

fn init_testnet(directory: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    // Refuse to overwrite any existing directory or its node databases.
    std::fs::create_dir(directory)?;
    for index in 0..3 {
        let mut config = demo_config();
        config.database = format!("node{}.redb", index + 1);
        config.mining = index != 0;
        config.tick_ms = 1000;
        config.hashes_per_tick = 1024;
        config.stop_after_blocks = None;
        config.miner = SigningKey::from_bytes(&[3 + index as u8; 32])
            .verifying_key()
            .to_bytes();
        config.api = Some(rubik_node::api::ApiConfig {
            listen: format!("127.0.0.1:{}", 42001 + index).parse()?,
            allowed_origins: vec![
                "http://localhost:3000".into(),
                "http://127.0.0.1:3000".into(),
            ],
        });
        config.network = Some(rubik_node::network::NetworkConfig {
            identity_file: Some(format!("node{}-p2p.key", index + 1)),
            listen: format!("/ip4/127.0.0.1/tcp/{}", 41001 + index),
            bootstrap: if index == 0 {
                vec![]
            } else {
                vec!["/ip4/127.0.0.1/tcp/41001".into()]
            },
            mdns: false,
            sync_ms: 500,
            max_peers: 8,
        });
        std::fs::write(
            std::path::Path::new(directory).join(format!("node{}.json", index + 1)),
            serde_json::to_vec_pretty(&config)?,
        )?;
    }
    let tx = Transaction::sign(
        &SigningKey::from_bytes(&[1; 32]),
        2026103102,
        SigningKey::from_bytes(&[2; 32]).verifying_key().to_bytes(),
        100,
        1,
        0,
    );
    std::fs::write(
        std::path::Path::new(directory).join("transfer.json"),
        serde_json::to_vec_pretty(&tx)?,
    )?;
    std::fs::write(
        std::path::Path::new(directory).join("transfer-http.json"),
        serde_json::to_vec_pretty(&rubik_node::api::SignedTransaction::from(&tx))?,
    )?;
    println!(
        "RubiKChain three-node localhost testnet created; public test allocation, no real assets."
    );
    Ok(())
}
