//! Explicitly insecure deterministic keys for a reproducible LOCAL demo only.
use cubik_core::{Block, Genesis, Transaction};
use cubik_storage::ChainStore;
use ed25519_dalek::SigningKey;

fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() != 2 || args[0] != "demo" {
        return Err("usage: cubik-node demo <database.redb> (local test keys only)".into());
    }
    let alice = SigningKey::from_bytes(&[1; 32]);
    let bob = SigningKey::from_bytes(&[2; 32]).verifying_key().to_bytes();
    let miner = SigningKey::from_bytes(&[3; 32]);
    let address = alice.verifying_key().to_bytes();
    let genesis = Genesis {
        chain_id: 2026103101,
        difficulty_bits: 8,
        allocations: vec![(address, 1_000_000)],
    };
    let mut store = ChainStore::open(&args[1], &genesis)?;
    let nonce = store.ledger().state.0[&address].nonce;
    let tx = Transaction::sign(&alice, genesis.chain_id, bob, 100, 1, nonce);
    let mut block = Block::candidate(store.ledger(), miner.verifying_key().to_bytes(), vec![tx])?;
    block.mine(1_000_000)?;
    store.append(&block)?;
    println!("CubiKChain PoW LOCAL DEMO — publicly known test keys, no real assets");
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
