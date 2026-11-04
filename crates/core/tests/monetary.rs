use ed25519_dalek::SigningKey;
use rubik_core::{monetary::*, Block, Error, Genesis, Ledger, Transaction};
fn genesis() -> Genesis {
    Genesis {
        timing: None,
        monetary_policy: Some(MonetaryPolicy::RubikCoinV1),
        chain_id: 99,
        difficulty_bits: 1,
        allocations: vec![],
    }
}
fn mine(ledger: &mut Ledger, miner: [u8; 32], txs: Vec<Transaction>) -> Block {
    let mut block = Block::candidate(ledger, miner, txs).unwrap();
    block.mine(1000).unwrap();
    ledger.apply(&block).unwrap();
    block
}
#[test]
fn schedule_has_exact_boundaries_and_never_exceeds_cap() {
    assert_eq!(subsidy(0), 0);
    assert_eq!(subsidy(1), 10 * COIN);
    assert_eq!(subsidy(HALVING_INTERVAL), 10 * COIN);
    assert_eq!(subsidy(HALVING_INTERVAL + 1), 5 * COIN);
    assert_eq!(subsidy(29 * HALVING_INTERVAL + 1), 1);
    assert_eq!(subsidy(30 * HALVING_INTERVAL + 1), 0);
    assert_eq!(subsidy(u64::MAX), 0);
    let total: u64 = (0..64)
        .map(|era| subsidy(era * HALVING_INTERVAL + 1) * HALVING_INTERVAL)
        .sum();
    assert!(total < MAX_SUPPLY);
    assert_eq!(MAX_SUPPLY - total, 27_300_000);
}
#[test]
fn no_premine_and_genesis_separates_legacy_rules() {
    let mut g = genesis();
    let tip = g.ledger().unwrap().tip;
    g.monetary_policy = None;
    assert_ne!(tip, g.ledger().unwrap().tip);
    g.monetary_policy = Some(MonetaryPolicy::RubikCoinV1);
    g.allocations.push(([1; 32], 0));
    assert_eq!(g.ledger().unwrap_err(), Error::Genesis);
}
#[test]
fn maturity_fees_and_commitments_are_atomic() {
    let key = SigningKey::from_bytes(&[1; 32]);
    let miner = key.verifying_key().to_bytes();
    let mut ledger = genesis().ledger().unwrap();
    for _ in 0..100 {
        mine(&mut ledger, miner, vec![]);
    }
    assert_eq!(ledger.state.0.get(&miner).map_or(0, |a| a.balance), 0);
    assert_eq!(
        ledger.rewards.as_ref().unwrap().locked_balance(&miner),
        100 * INITIAL_SUBSIDY
    );
    let tx = Transaction::sign(&key, 99, [2; 32], COIN, 100, 0);
    let mut early = genesis().ledger().unwrap();
    mine(&mut early, miner, vec![]);
    let before = early.clone();
    assert!(Block::candidate(&early, miner, vec![tx.clone()]).is_err());
    assert_eq!(early, before);
    // Block 1 unlocks at the start of block 101, including for transactions in that block.
    mine(&mut ledger, miner, vec![tx]);
    assert_eq!(ledger.state.0[&miner].balance, INITIAL_SUBSIDY - COIN - 100);
    assert_eq!(ledger.state.0[&[2; 32]].balance, COIN);
    assert_eq!(
        ledger.rewards.as_ref().unwrap().pending[&201].1,
        INITIAL_SUBSIDY + 100
    );
    let mut forged = Block::candidate(&ledger, miner, vec![]).unwrap();
    forged.header.state_root = ledger.state.root();
    forged.mine(1000).unwrap();
    let before = ledger.clone();
    assert_eq!(ledger.apply(&forged), Err(Error::Commitment));
    assert_eq!(ledger, before);
    for _ in 102..=201 {
        mine(&mut ledger, [3; 32], vec![]);
    }
    assert!(!ledger.rewards.as_ref().unwrap().pending.contains_key(&201));
    let total: u64 = ledger.state.0.values().map(|a| a.balance).sum::<u64>()
        + ledger
            .rewards
            .as_ref()
            .unwrap()
            .pending
            .values()
            .map(|(_, amount)| *amount)
            .sum::<u64>();
    assert_eq!(total, ledger.rewards.as_ref().unwrap().minted);
}
#[test]
fn reorg_replaces_rewards_not_just_balances() {
    let g = genesis();
    let mut chain = rubik_core::chain::Chain::new(&g).unwrap();
    let mut a = g.ledger().unwrap();
    let mut b = a.clone();
    for _ in 0..101 {
        chain.insert(mine(&mut a, [1; 32], vec![])).unwrap();
    }
    assert_eq!(chain.ledger().state.0[&[1; 32]].balance, INITIAL_SUBSIDY);
    for _ in 0..102 {
        chain.insert(mine(&mut b, [2; 32], vec![])).unwrap();
    }
    assert_eq!(chain.ledger(), &b);
    assert!(!chain.ledger().state.0.contains_key(&[1; 32]));
    assert_eq!(
        chain
            .ledger()
            .rewards
            .as_ref()
            .unwrap()
            .locked_balance(&[1; 32]),
        0
    );
}

#[test]
fn monetary_cap_and_overflow_fail_without_committing_state() {
    let mut ledger = genesis().ledger().unwrap();
    ledger.rewards.as_mut().unwrap().minted = MAX_SUPPLY;
    let before = ledger.clone();
    assert_eq!(
        Block::candidate(&ledger, [3; 32], vec![]),
        Err(Error::Overflow)
    );
    assert_eq!(ledger, before);
    ledger.height = u64::MAX;
    assert_eq!(
        Block::candidate(&ledger, [3; 32], vec![]),
        Err(Error::Overflow)
    );
}
