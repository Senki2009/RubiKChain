use ed25519_dalek::SigningKey;
use proptest::prelude::*;
use rubik_core::{
    crypto::{hash, merkle_root},
    Account, Block, Error, Genesis, Transaction,
};

fn key(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}
fn genesis() -> Genesis {
    Genesis {
        timing: None,
        monetary_policy: None,
        chain_id: 42,
        difficulty_bits: 4,
        allocations: vec![(key(1).verifying_key().to_bytes(), 1000)],
    }
}
fn transfer(amount: u64, nonce: u64) -> Transaction {
    Transaction::sign(
        &key(1),
        42,
        key(2).verifying_key().to_bytes(),
        amount,
        2,
        nonce,
    )
}

#[test]
fn signed_transfer_fees_and_replay() {
    let mut ledger = genesis().ledger().unwrap();
    let tx = transfer(100, 0);
    let block = mined(&ledger, &key(3), vec![tx.clone()]).unwrap();
    ledger.apply(&block).unwrap();
    assert_eq!(
        ledger.state.0[&tx.sender],
        Account {
            balance: 898,
            nonce: 1
        }
    );
    assert_eq!(ledger.state.0[&tx.recipient].balance, 100);
    assert_eq!(
        ledger.state.0[&key(3).verifying_key().to_bytes()].balance,
        2
    );
    let before = ledger.clone();
    assert_eq!(
        ledger
            .state
            .execute(&tx, 42, key(3).verifying_key().to_bytes()),
        Err(Error::Nonce)
    );
    assert_eq!(ledger, before);
    assert_eq!(ledger.apply(&block), Err(Error::Parent));
}

#[test]
fn rejects_signature_tampering_chain_and_nonce() {
    let mut state = genesis().ledger().unwrap().state;
    let before = state.clone();
    let mut tx = transfer(10, 0);
    tx.amount += 1;
    assert_eq!(state.execute(&tx, 42, [3; 32]), Err(Error::Signature));
    assert_eq!(
        state.execute(&transfer(10, 0), 43, [3; 32]),
        Err(Error::Chain)
    );
    assert_eq!(
        state.execute(&transfer(10, 1), 42, [3; 32]),
        Err(Error::Nonce)
    );
    tx.signature.clear();
    assert_eq!(tx.verify(42), Err(Error::Signature));
    assert_eq!(state, before);
}

#[test]
fn rejects_overspend_zero_and_arithmetic_overflow_atomically() {
    let mut ledger = genesis().ledger().unwrap();
    for (amount, error) in [
        (999, Error::Balance),
        (0, Error::Amount),
        (u64::MAX, Error::Overflow),
    ] {
        let before = ledger.state.clone();
        assert_eq!(
            ledger
                .state
                .execute(&transfer(amount, 0), 42, key(3).verifying_key().to_bytes()),
            Err(error)
        );
        assert_eq!(ledger.state, before);
    }
    let sender = key(1).verifying_key().to_bytes();
    ledger.state.0.get_mut(&sender).unwrap().nonce = u64::MAX;
    let before = ledger.state.clone();
    assert_eq!(
        ledger.state.execute(
            &transfer(1, u64::MAX),
            42,
            key(3).verifying_key().to_bytes()
        ),
        Err(Error::Overflow)
    );
    assert_eq!(ledger.state, before);
}

#[test]
fn recipient_overflow_rolls_back_debit() {
    let mut ledger = genesis().ledger().unwrap();
    ledger.state.0.insert(
        key(2).verifying_key().to_bytes(),
        Account {
            balance: u64::MAX,
            nonce: 0,
        },
    );
    let before = ledger.state.clone();
    assert_eq!(
        ledger
            .state
            .execute(&transfer(1, 0), 42, key(3).verifying_key().to_bytes()),
        Err(Error::Overflow)
    );
    assert_eq!(ledger.state, before);
}

#[test]
fn all_account_alias_patterns_conserve_supply() {
    let sender = key(1).verifying_key().to_bytes();
    let other = key(2).verifying_key().to_bytes();
    for (recipient, proposer) in [
        (sender, sender),
        (sender, other),
        (other, sender),
        (other, other),
    ] {
        let mut state = genesis().ledger().unwrap().state;
        let tx = Transaction::sign(&key(1), 42, recipient, 10, 2, 0);
        state.execute(&tx, 42, proposer).unwrap();
        assert_eq!(state.0.values().map(|a| a.balance).sum::<u64>(), 1000);
        assert_eq!(state.0[&sender].nonce, 1);
    }
}

#[test]
fn invalid_second_transaction_rolls_back_entire_block() {
    let mut ledger = genesis().ledger().unwrap();
    let before = ledger.clone();
    let mut block = mined(&ledger, &key(3), vec![transfer(10, 0), transfer(10, 1)]).unwrap();
    block.transactions[1] = transfer(10, 0);
    block.header.transaction_root = merkle_root(
        &block
            .transactions
            .iter()
            .map(Transaction::id)
            .collect::<Vec<_>>(),
    );
    block.mine(100_000).unwrap();
    assert_eq!(ledger.apply(&block), Err(Error::Nonce));
    assert_eq!(ledger, before);
}

#[test]
fn validates_all_block_commitments_and_miner_fees() {
    let ledger = genesis().ledger().unwrap();
    let valid = mined(&ledger, &key(3), vec![transfer(10, 0)]).unwrap();
    for field in 0..6 {
        let mut block = valid.clone();
        match field {
            0 => block.header.state_root[0] ^= 1,
            1 => block.header.transaction_root[0] ^= 1,
            2 => block.header.transaction_count += 1,
            3 => block.header.parent[0] ^= 1,
            4 => block.header.chain_id += 1,
            _ => block.header.miner = key(2).verifying_key().to_bytes(),
        }
        block.mine(100_000).unwrap();
        let mut candidate = ledger.clone();
        assert!(candidate.apply(&block).is_err());
        assert_eq!(candidate, ledger);
    }
    assert!(mined(&ledger, &key(2), vec![]).is_ok());
}

#[test]
fn genesis_is_order_independent_but_binds_configuration() {
    let mut a = genesis();
    a.allocations.push((key(2).verifying_key().to_bytes(), 10));
    let mut b = a.clone();
    b.allocations.reverse();
    assert_eq!(a.ledger().unwrap(), b.ledger().unwrap());
    b.chain_id += 1;
    assert_ne!(a.ledger().unwrap().tip, b.ledger().unwrap().tip);
    b = a.clone();
    b.allocations.push(b.allocations[0]);
    assert_eq!(b.ledger(), Err(Error::Genesis));
    b = a;
    b.allocations[0].1 = u64::MAX;
    assert_eq!(b.ledger(), Err(Error::Overflow));
}

#[test]
fn merkle_empty_single_odd_and_order() {
    let a = hash(&[b"a"]);
    let b = hash(&[b"b"]);
    let c = hash(&[b"c"]);
    assert_eq!(merkle_root(&[]), hash(&[b"rubik/empty/v1"]));
    assert_eq!(merkle_root(&[a]), hash(&[b"rubik/leaf/v1", &a]));
    assert_ne!(merkle_root(&[a, b]), merkle_root(&[b, a]));
    assert_eq!(merkle_root(&[a, b, c]), merkle_root(&[a, b, c, c]));
    // Header transaction_count is mandatory because duplicate-last roots can alias.
}

#[test]
fn canonical_bytes_match_independent_layout() {
    let tx = transfer(10, 7);
    let mut expected = b"rubik/tx/v1".to_vec();
    expected.extend([42, 0, 0, 0, 0, 0, 0, 0]);
    expected.extend(tx.sender);
    expected.extend(tx.recipient);
    expected.extend([
        10, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0,
    ]);
    assert_eq!(tx.signing_bytes(), expected);
    let bytes = serde_json::to_vec(&tx).unwrap();
    assert_eq!(rubik_core::wire::transaction(&bytes).unwrap().id(), tx.id());
}

#[test]
fn bounded_parsers_reject_malformed_oversize_and_unknown_fields() {
    assert!(rubik_core::wire::transaction(&vec![0; 4097]).is_err());
    assert!(rubik_core::wire::block(&vec![0; 1024 * 1024 + 1]).is_err());
    assert!(rubik_core::wire::transaction(b"{}").is_err());
    let mut value = serde_json::to_value(transfer(10, 0)).unwrap();
    value["unexpected"] = true.into();
    assert!(rubik_core::wire::transaction(&serde_json::to_vec(&value).unwrap()).is_err());
}

#[test]
fn block_limits_pow_and_transaction_substitution() {
    let ledger = genesis().ledger().unwrap();
    assert_eq!(
        mined(&ledger, &key(3), vec![transfer(1, 0); 1025]),
        Err(Error::Limit)
    );
    let mut block = mined(&ledger, &key(3), vec![transfer(1, 0)]).unwrap();
    while block.id() <= block.header.target {
        block.header.nonce += 1;
    }
    assert_eq!(ledger.clone().apply(&block), Err(Error::ProofOfWork));
    block.mine(100_000).unwrap();
    block.transactions[0] = transfer(2, 0);
    assert_eq!(ledger.clone().apply(&block), Err(Error::Commitment));
}

#[test]
fn zero_fee_is_invalid_and_supply_bound_is_inclusive() {
    let mut ledger = genesis().ledger().unwrap();
    let tx = Transaction::sign(&key(1), 42, [2; 32], 1, 0, 0);
    assert_eq!(
        ledger
            .state
            .execute(&tx, 42, key(3).verifying_key().to_bytes()),
        Err(Error::Amount)
    );
    let mut genesis = genesis();
    genesis.allocations[0].1 = u64::MAX;
    assert!(genesis.ledger().is_ok());
}

proptest! {
    #[test]
    fn transfers_preserve_supply_and_rejected_transfers_preserve_state(amount in 1u64..2000, fee in 1u64..100) {
        let mut ledger = genesis().ledger().unwrap();
        let before = ledger.state.clone();
        let tx = Transaction::sign(&key(1), 42, key(2).verifying_key().to_bytes(), amount, fee, 0);
        let result = ledger.state.execute(&tx, 42, key(3).verifying_key().to_bytes());
        if amount + fee <= 1000 {
            prop_assert!(result.is_ok());
            prop_assert_eq!(ledger.state.0.values().map(|a| a.balance as u128).sum::<u128>(), 1000);
        } else {
            prop_assert_eq!(result, Err(Error::Balance));
            prop_assert_eq!(ledger.state, before);
        }
    }

    #[test]
    fn arbitrary_payloads_do_not_panic(bytes in prop::collection::vec(any::<u8>(), 0..8192)) {
        let _ = rubik_core::wire::transaction(&bytes);
        let _ = rubik_core::wire::block(&bytes);
    }
}

fn mined(
    ledger: &rubik_core::Ledger,
    key: &SigningKey,
    transactions: Vec<Transaction>,
) -> rubik_core::Result<Block> {
    let mut block = Block::candidate(ledger, key.verifying_key().to_bytes(), transactions)?;
    block.mine(100_000)?;
    Ok(block)
}
