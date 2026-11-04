//! Fixed RubikCoin issuance policy. Amounts are integer atomic units.
use crate::{crypto::hash, Address, Error, Hash, Result, State};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const COIN: u64 = 100_000_000;
pub const MAX_SUPPLY: u64 = 42_000_000 * COIN;
pub const INITIAL_SUBSIDY: u64 = 10 * COIN;
pub const HALVING_INTERVAL: u64 = 2_100_000;
pub const MATURITY: u64 = 100;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MonetaryPolicy {
    RubikCoinV1,
}

pub fn subsidy(height: u64) -> u64 {
    if height == 0 {
        return 0;
    }
    let era = (height - 1) / HALVING_INTERVAL;
    if era >= 64 {
        0
    } else {
        INITIAL_SUBSIDY >> era
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Rewards {
    pub minted: u64,
    /// Height at which one block's combined subsidy and fees become spendable.
    pub pending: BTreeMap<u64, (Address, u64)>,
}
impl Rewards {
    pub fn root(&self, state: &State) -> Hash {
        let mut bytes = b"rubik/monetary-state/v1".to_vec();
        bytes.extend(state.root());
        bytes.extend(self.minted.to_le_bytes());
        bytes.extend((self.pending.len() as u64).to_le_bytes());
        for (height, (miner, amount)) in &self.pending {
            bytes.extend(height.to_le_bytes());
            bytes.extend(miner);
            bytes.extend(amount.to_le_bytes());
        }
        hash(&[&bytes])
    }
    pub(crate) fn mature(&mut self, state: &mut State, height: u64) -> Result<()> {
        if let Some((miner, amount)) = self.pending.remove(&height) {
            let account = state.0.entry(miner).or_default();
            account.balance = account.balance.checked_add(amount).ok_or(Error::Overflow)?;
        }
        Ok(())
    }
    pub(crate) fn issue(&mut self, height: u64, miner: Address, fees: u64) -> Result<()> {
        let subsidy = subsidy(height);
        self.minted = self
            .minted
            .checked_add(subsidy)
            .filter(|n| *n <= MAX_SUPPLY)
            .ok_or(Error::Overflow)?;
        let amount = subsidy.checked_add(fees).ok_or(Error::Overflow)?;
        if amount > 0 {
            let unlock = height.checked_add(MATURITY).ok_or(Error::Overflow)?;
            if self.pending.insert(unlock, (miner, amount)).is_some() {
                return Err(Error::Commitment);
            }
        }
        Ok(())
    }
    pub fn locked_balance(&self, address: &Address) -> u64 {
        // Consensus bounds total supply below u64::MAX.
        self.pending
            .values()
            .filter(|(miner, _)| miner == address)
            .map(|(_, amount)| amount)
            .sum()
    }
}
