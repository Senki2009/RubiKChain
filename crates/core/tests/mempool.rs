use ed25519_dalek::SigningKey;
use rubik_core::{
    mempool::{Mempool, PoolError},
    Genesis, Transaction,
};

fn key(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}
fn ledger() -> rubik_core::Ledger {
    Genesis {
        timing: None,
        monetary_policy: None,
        chain_id: 10,
        difficulty_bits: 4,
        allocations: vec![
            (key(1).verifying_key().to_bytes(), 1000),
            (key(2).verifying_key().to_bytes(), 1000),
        ],
    }
    .ledger()
    .unwrap()
}
fn tx(sender: u8, nonce: u64, amount: u64, fee: u64) -> Transaction {
    Transaction::sign(&key(sender), 10, [9; 32], amount, fee, nonce)
}

#[test]
fn rejects_duplicate_conflicting_nonce_gaps_and_reserved_overspend() {
    let state = ledger();
    let mut pool = Mempool::new(10, 100_000);
    pool.insert(tx(1, 0, 600, 1), &state).unwrap();
    assert!(matches!(
        pool.insert(tx(1, 0, 600, 1), &state),
        Err(PoolError::Conflict)
    ));
    assert!(matches!(
        pool.insert(tx(1, 0, 10, 2), &state),
        Err(PoolError::Conflict)
    ));
    assert!(matches!(
        pool.insert(tx(1, 2, 10, 1), &state),
        Err(PoolError::Nonce)
    ));
    assert!(matches!(
        pool.insert(tx(1, 1, 400, 1), &state),
        Err(PoolError::Balance)
    ));
    assert_eq!(pool.len(), 1);
}

#[test]
fn validates_signatures_chain_and_entry_byte_limits() {
    let state = ledger();
    let transfer = tx(1, 0, 10, 1);
    let size = serde_json::to_vec(&transfer).unwrap().len();
    let mut pool = Mempool::new(1, size);
    let mut bad = transfer.clone();
    bad.signature[0] ^= 1;
    assert!(pool.insert(bad, &state).is_err());
    let wrong = Transaction::sign(&key(1), 11, [9; 32], 10, 1, 0);
    assert!(pool.insert(wrong, &state).is_err());
    pool.insert(transfer.clone(), &state).unwrap();
    assert_eq!(pool.bytes(), size);
    assert!(matches!(
        pool.insert(tx(2, 0, 10, 1), &state),
        Err(PoolError::Full)
    ));
    let mut small = Mempool::new(10, size - 1);
    assert!(matches!(
        small.insert(transfer, &state),
        Err(PoolError::Full)
    ));
    assert_eq!(small.bytes(), 0);
}

#[test]
fn prioritizes_executable_fees_without_breaking_nonce_dependencies() {
    let state = ledger();
    let mut pool = Mempool::new(10, 100_000);
    let a = tx(1, 0, 10, 1);
    let b = tx(1, 1, 10, 100);
    let c = tx(2, 0, 10, 10);
    for transfer in [&a, &b, &c] {
        pool.insert(transfer.clone(), &state).unwrap();
    }
    assert_eq!(
        pool.select(&state, [3; 32], 3),
        vec![c.clone(), a.clone(), b]
    );
    assert_eq!(pool.select(&state, [3; 32], 1), vec![c]);
    assert!(pool.select(&state, [3; 32], 0).is_empty());
    assert_eq!(pool.len(), 3);
}

#[test]
fn reconcile_removes_confirmed_and_recovers_disconnected_transfers() {
    let original = ledger();
    let mut advanced = original.clone();
    let a = tx(1, 0, 10, 1);
    let b = tx(1, 1, 10, 2);
    let mut pool = Mempool::new(10, 100_000);
    pool.insert(a.clone(), &original).unwrap();
    pool.insert(b.clone(), &original).unwrap();
    advanced.state.execute(&a, 10, [3; 32]).unwrap();
    pool.reconcile(&advanced, vec![]);
    assert_eq!(pool.select(&advanced, [3; 32], 10), vec![b.clone()]);
    pool.reconcile(&original, vec![a.clone()]);
    assert_eq!(pool.select(&original, [3; 32], 10), vec![a, b]);
}

#[test]
fn reorg_conflicts_choose_higher_fee_deterministically_and_recheck_balance() {
    let state = ledger();
    let low = tx(1, 0, 10, 1);
    let high = tx(1, 0, 10, 3);
    let mut pool = Mempool::new(10, 100_000);
    pool.insert(low.clone(), &state).unwrap();
    pool.reconcile(&state, vec![high.clone(), low]);
    assert_eq!(pool.select(&state, [3; 32], 10), vec![high]);
    let mut poor = state;
    poor.state
        .0
        .get_mut(&key(1).verifying_key().to_bytes())
        .unwrap()
        .balance = 1;
    pool.reconcile(&poor, vec![]);
    assert!(pool.is_empty());
    assert_eq!(pool.bytes(), 0);
}
