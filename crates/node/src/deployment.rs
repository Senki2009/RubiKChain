//! Public configuration preparation only: no keys, network access or database writes.
use rubik_core::{Genesis, Hash};
use rubik_node::{api::ApiConfig, network::NetworkConfig, Config};
use serde::Deserialize;
use serde_json::json;
use std::path::Path;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Allocation {
    address: String,
    balance: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Spec {
    #[serde(default)]
    timing: Option<rubik_core::timing::TimingConfig>,
    #[serde(default)]
    monetary_policy: Option<rubik_core::monetary::MonetaryPolicy>,
    chain_id: String,
    difficulty_bits: u8,
    allocations: Vec<Allocation>,
    miner: String,
    mining: bool,
    #[serde(default)]
    mining_backend: rubik_node::MiningBackend,
    listen: String,
    bootstrap: Vec<String>,
    api_listen: String,
}

fn address(value: &str) -> Result<Hash> {
    if value.len() != 64 {
        return Err("address must be 64 hexadecimal characters".into());
    }
    hex::decode(value)?
        .try_into()
        .map_err(|_| "invalid address length".into())
}

fn decimal(value: &str) -> Result<u64> {
    let n: u64 = value.parse()?;
    if n.to_string() != value {
        return Err("expected canonical unsigned decimal string".into());
    }
    Ok(n)
}

fn summary(config: &Config) -> Result<serde_json::Value> {
    config.validate()?;
    Ok(json!({
        "chain_id": config.genesis.chain_id.to_string(),
        "genesis": hex::encode(config.genesis.ledger()?.tip),
        "difficulty_bits": config.genesis.difficulty_bits,
        "monetary_policy": config.genesis.monetary_policy,
        "timing": config.genesis.timing,
        "mining": config.mining,
        "mining_backend": config.mining_backend,
        "miner": hex::encode(config.miner),
        "network": config.network,
        "api": config.api,
        "database": config.database
    }))
}

pub fn check(path: &str) -> Result<()> {
    let config: Config = serde_json::from_slice(&super::read_bounded(path, 65_536)?)?;
    println!("{}", serde_json::to_string_pretty(&summary(&config)?)?);
    Ok(())
}

pub fn init(spec_path: &str, directory: &str) -> Result<()> {
    let spec: Spec = serde_json::from_slice(&super::read_bounded(spec_path, 65_536)?)?;
    if spec.allocations.len() > 256 {
        return Err("at most 256 genesis allocations".into());
    }
    let allocations = spec
        .allocations
        .iter()
        .map(|entry| Ok((address(&entry.address)?, decimal(&entry.balance)?)))
        .collect::<Result<Vec<_>>>()?;
    let config = Config {
        database: "chain.redb".into(),
        genesis: Genesis {
            timing: spec.timing,
            monetary_policy: spec.monetary_policy,
            chain_id: decimal(&spec.chain_id)?,
            difficulty_bits: spec.difficulty_bits,
            allocations,
        },
        miner: address(&spec.miner)?,
        mining: spec.mining,
        mining_backend: spec.mining_backend,
        tick_ms: 1000,
        hashes_per_tick: 1024,
        pool_entries: 1024,
        pool_bytes: 1_048_576,
        queue_capacity: 32,
        stop_after_blocks: None,
        run_for_ms: None,
        network: Some(NetworkConfig {
            identity_file: Some("p2p-identity.key".into()),
            listen: spec.listen,
            bootstrap: spec.bootstrap,
            mdns: false,
            sync_ms: 500,
            max_peers: 8,
        }),
        api: Some(ApiConfig {
            listen: spec.api_listen.parse()?,
            allowed_origins: vec![],
        }),
    };
    let manifest = summary(&config)?;
    let config_bytes = serde_json::to_vec_pretty(&config)?;
    if config_bytes.len() > 65_536 {
        return Err("generated config exceeds size limit".into());
    }
    // Validate all input before creating anything. Never reuse an existing directory.
    std::fs::create_dir(directory)?;
    std::fs::write(Path::new(directory).join("node.json"), config_bytes)?;
    std::fs::write(
        Path::new(directory).join("manifest.json"),
        serde_json::to_vec_pretty(&manifest)?,
    )?;
    println!("{}", serde_json::to_string_pretty(&manifest)?);
    Ok(())
}
