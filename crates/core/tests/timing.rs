use rubik_core::{timing::*, Block, Error, Genesis, Ledger};
fn genesis() -> Genesis {
    Genesis {
        timing: Some(TimingConfig { genesis_time: 1000 }),
        monetary_policy: None,
        chain_id: 777,
        difficulty_bits: 4,
        allocations: vec![],
    }
}
fn mine(ledger: &mut Ledger, delta: u64, miner: [u8; 32]) -> Block {
    let time = ledger.timing.as_ref().unwrap().last_time + delta;
    let mut block = Block::candidate_at(ledger, miner, vec![], Some(time)).unwrap();
    block.mine(1_000_000).unwrap();
    ledger.apply(&block).unwrap();
    block
}
#[test]
fn retarget_vectors_clamps_and_exact_work() {
    for (elapsed, numerator, denominator) in [
        (3600, 1, 1),
        (1800, 1, 2),
        (7200, 2, 1),
        (1, 1, 4),
        (u64::MAX - 1000, 4, 1),
    ] {
        let mut t = Timing::new(&TimingConfig { genesis_time: 1000 }, 8).unwrap();
        let q = t.quantum;
        t.advance(60, 1000 + elapsed).unwrap();
        assert_eq!(t.quantum, q * numerator / denominator);
        assert_eq!(t.work(), (1u128 << 64) / u128::from(t.quantum));
        assert_eq!(&t.target()[8..], &[255; 24]);
    }
    let mut hard = Timing::new(&TimingConfig { genesis_time: 0 }, 24).unwrap();
    hard.advance(60, 1).unwrap();
    assert_eq!(hard.quantum, MIN_QUANTUM);
    let mut easy = Timing::new(&TimingConfig { genesis_time: 0 }, 1).unwrap();
    easy.advance(60, 100000).unwrap();
    assert_eq!(easy.quantum, MAX_QUANTUM);
    assert!(Timing::new(
        &TimingConfig {
            genesis_time: u64::MAX
        },
        8
    )
    .is_err());
}
#[test]
fn epoch_boundary_uses_old_target_then_new_target_and_work() {
    let mut ledger = genesis().ledger().unwrap();
    let old_target = ledger.target().unwrap();
    for _ in 0..59 {
        mine(&mut ledger, 30, [1; 32]);
    }
    assert_eq!(ledger.target().unwrap(), old_target);
    let boundary = mine(&mut ledger, 30, [1; 32]);
    assert_eq!(boundary.header.target, old_target);
    assert_eq!(ledger.chainwork, 60 * 16);
    assert_eq!(ledger.timing.as_ref().unwrap().quantum, 1u64 << 59);
    let mut wrong = Block::candidate_at(&ledger, [1; 32], vec![], Some(2801)).unwrap();
    wrong.header.target = old_target;
    wrong.mine(10000).unwrap();
    let before = ledger.clone();
    assert_eq!(ledger.apply(&wrong), Err(Error::Difficulty));
    assert_eq!(ledger, before);
    mine(&mut ledger, 30, [1; 32]);
    assert_eq!(ledger.chainwork, 60 * 16 + 32);
}
#[test]
fn timestamps_are_bound_and_legacy_encoding_is_unchanged() {
    let mut g = genesis();
    let mut ledger = g.ledger().unwrap();
    assert!(Block::candidate(&ledger, [1; 32], vec![]).is_err());
    for time in [0, 999, 1000] {
        assert!(Block::candidate_at(&ledger, [1; 32], vec![], Some(time)).is_err());
    }
    let block = mine(&mut ledger, 60, [1; 32]);
    let mut changed = block.clone();
    changed.header.timestamp = Some(1061);
    assert_ne!(block.id(), changed.id());
    let mut invalid = Block::candidate_at(&ledger, [1; 32], vec![], Some(1120)).unwrap();
    invalid.header.timestamp = Some(1060);
    invalid.mine(10000).unwrap();
    let before = ledger.clone();
    assert_eq!(ledger.apply(&invalid), Err(Error::Timestamp));
    assert_eq!(ledger, before);
    let timed_tip = g.ledger().unwrap().tip;
    g.timing = None;
    let legacy = g.ledger().unwrap();
    assert_ne!(legacy.tip, timed_tip);
    assert!(Block::candidate_at(&legacy, [1; 32], vec![], Some(1)).is_err());
    let legacy_block = Block::candidate(&legacy, [1; 32], vec![]).unwrap();
    assert!(legacy_block.header.bytes().starts_with(b"rubik/block/v1"));
    assert!(!serde_json::to_string(&legacy_block)
        .unwrap()
        .contains("timestamp"));
    assert_eq!(check_future(Some(1120), 1000), Ok(()));
    assert_eq!(check_future(Some(1121), 1000), Err(Error::Timestamp));
    assert_eq!(check_future(Some(u64::MAX), u64::MAX), Ok(()));
}
#[test]
fn fork_choice_uses_work_not_height_and_restores_timing() {
    let g = genesis();
    let mut chain = rubik_core::chain::Chain::new(&g).unwrap();
    let mut fast = g.ledger().unwrap();
    let mut slow = fast.clone();
    for _ in 0..70 {
        chain.insert(mine(&mut slow, 120, [2; 32])).unwrap();
    }
    for _ in 0..65 {
        chain.insert(mine(&mut fast, 30, [1; 32])).unwrap();
    }
    assert!(fast.height < slow.height);
    assert!(fast.chainwork > slow.chainwork);
    assert_eq!(chain.ledger(), &fast);
}
