use proptest::prelude::*;
use rubik_core::{chain::Chain, pow, Block, Error, Genesis, Ledger};

fn genesis() -> Genesis {
    Genesis {
        timing: None,
        monetary_policy: None,
        chain_id: 99,
        difficulty_bits: 4,
        allocations: vec![],
    }
}
fn mine(ledger: &Ledger, miner: u8) -> Block {
    let mut block = Block::candidate(ledger, [miner; 32], vec![]).unwrap();
    block.mine(100_000).unwrap();
    block
}

#[test]
fn target_boundaries_and_work_are_exact() {
    assert_eq!(pow::target(0), Err(Error::Difficulty));
    assert_eq!(pow::target(25), Err(Error::Difficulty));
    let target = pow::target(8).unwrap();
    assert_eq!(target[0], 0);
    assert_eq!(&target[1..], &[255; 31]);
    assert_eq!(pow::target(9).unwrap()[1], 127);
    assert_eq!(pow::work(8).unwrap(), 256);
    assert_eq!(pow::work(24).unwrap(), 16_777_216);
}

#[test]
fn rejects_target_substitution_and_invalid_pow_without_mutation() {
    let ledger = genesis().ledger().unwrap();
    let mut block = mine(&ledger, 1);
    block.header.target = [255; 32];
    let mut next = ledger.clone();
    assert_eq!(next.apply(&block), Err(Error::Difficulty));
    assert_eq!(next, ledger);
    block.header.target = pow::target(ledger.difficulty_bits).unwrap();
    while block.id() <= block.header.target {
        block.header.nonce += 1;
    }
    assert_eq!(next.apply(&block), Err(Error::ProofOfWork));
    assert_eq!(next, ledger);
}

#[test]
fn bounded_mining_and_nonce_exhaustion() {
    let ledger = genesis().ledger().unwrap();
    let mut block = Block::candidate(&ledger, [1; 32], vec![]).unwrap();
    let before = block.clone();
    assert_eq!(block.mine(0), Err(Error::MiningExhausted));
    assert_eq!(block, before);
    // An intentionally impossible test target isolates nonce overflow behavior.
    block.header.target = [0; 32];
    block.header.nonce = u64::MAX;
    assert!(block.id() > block.header.target);
    assert_eq!(block.mine(1), Err(Error::MiningExhausted));
    assert_eq!(block.header.nonce, u64::MAX);
}

#[test]
fn genesis_binds_difficulty_and_chainwork_overflow_is_atomic() {
    let mut g = genesis();
    let mut ledger = g.ledger().unwrap();
    g.difficulty_bits += 1;
    assert_ne!(ledger.tip, g.ledger().unwrap().tip);
    let block = mine(&ledger, 1);
    ledger.chainwork = u128::MAX;
    let before = ledger.clone();
    assert_eq!(ledger.apply(&block), Err(Error::Overflow));
    assert_eq!(ledger, before);
}

#[test]
fn fork_choice_is_arrival_order_independent_and_uses_accumulated_work() {
    let g = genesis();
    let initial = g.ledger().unwrap();
    let a = mine(&initial, 1);
    let b = mine(&initial, 2);
    let mut first = Chain::new(&g).unwrap();
    let mut second = Chain::new(&g).unwrap();
    for block in [a.clone(), b.clone()] {
        first.insert(block).unwrap();
    }
    for block in [b.clone(), a.clone()] {
        second.insert(block).unwrap();
    }
    assert_eq!(first.ledger(), second.ledger());
    assert_eq!(first.ledger().tip, a.id().min(b.id()));
    assert_eq!(first.ledger().chainwork, 16);
    let loser = if a.id() > b.id() { a } else { b };
    let extension = mine(first.state_at(&loser.id()).unwrap(), 3);
    assert!(first.insert(extension.clone()).unwrap());
    assert!(second.insert(extension.clone()).unwrap());
    assert_eq!(first.ledger(), second.ledger());
    assert_eq!(first.ledger().chainwork, 32);
    assert_eq!(first.canonical_block(1), Some(&loser));
    assert_eq!(first.canonical_block(2), Some(&extension));
    assert_eq!(first.insert(extension), Err(Error::Duplicate));
}

#[test]
fn unknown_parent_and_invalid_side_branch_never_enter_chain() {
    let g = genesis();
    let mut chain = Chain::new(&g).unwrap();
    let block = mine(chain.ledger(), 1);
    let mut child_state = chain.ledger().clone();
    child_state.apply(&block).unwrap();
    let child = mine(&child_state, 2);
    assert_eq!(chain.insert(child.clone()), Err(Error::Parent));
    assert!(chain.is_empty());
    let mut invalid = block.clone();
    invalid.header.state_root = [0; 32];
    invalid.mine(100_000).unwrap();
    assert_eq!(chain.insert(invalid), Err(Error::Commitment));
    chain.insert(block).unwrap();
    chain.insert(child).unwrap();
    assert_eq!(chain.len(), 2);
}

proptest! {
    #[test]
    fn target_comparison_matches_leading_zero_bits(bits in 1u8..=24, bytes in any::<[u8;32]>()) {
        let leading = bytes.iter().take_while(|&&b| b == 0).count() as u32 * 8;
        let leading = leading + bytes.iter().find(|&&b| b != 0).map_or(0, |b| b.leading_zeros());
        prop_assert_eq!(bytes <= pow::target(bits).unwrap(), leading >= bits as u32);
    }
}
