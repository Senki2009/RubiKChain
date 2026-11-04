//! Opt-in bounded testnet retarget. No wall clock is consulted during replay.
use crate::{Error, Hash, Result};
use serde::{Deserialize, Serialize};
pub const BLOCK_SECONDS: u64 = 60;
pub const EPOCH_BLOCKS: u64 = 60;
pub const EPOCH_SECONDS: u64 = BLOCK_SECONDS * EPOCH_BLOCKS;
pub const FUTURE_SECONDS: u64 = 120;
pub const MIN_QUANTUM: u64 = 1 << 40; // hardest: 24 leading zero bits
pub const MAX_QUANTUM: u64 = 1 << 63; // easiest: 1 leading zero bit

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct TimingConfig {
    pub genesis_time: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Timing {
    pub last_time: u64,
    pub epoch_start: u64,
    /// Target + 1 = quantum * 2^192. Integer precision, no floating point.
    pub quantum: u64,
}
impl Timing {
    pub fn new(config: &TimingConfig, bits: u8) -> Result<Self> {
        crate::pow::target(bits)?;
        if config.genesis_time > u64::MAX - EPOCH_SECONDS {
            return Err(Error::Timestamp);
        }
        Ok(Self {
            last_time: config.genesis_time,
            epoch_start: config.genesis_time,
            quantum: 1u64 << (64 - bits),
        })
    }
    pub fn target(&self) -> Hash {
        let mut target = [255; 32];
        target[..8].copy_from_slice(&(self.quantum - 1).to_be_bytes());
        target
    }
    pub fn work(&self) -> u128 {
        (1u128 << 64) / self.quantum as u128
    }
    pub fn advance(&mut self, height: u64, timestamp: u64) -> Result<()> {
        if timestamp <= self.last_time {
            return Err(Error::Timestamp);
        }
        if height.is_multiple_of(EPOCH_BLOCKS) {
            let elapsed = timestamp
                .checked_sub(self.epoch_start)
                .ok_or(Error::Timestamp)?
                .clamp(EPOCH_SECONDS / 4, EPOCH_SECONDS * 4);
            self.quantum = ((self.quantum as u128 * elapsed as u128) / EPOCH_SECONDS as u128)
                .clamp(MIN_QUANTUM as u128, MAX_QUANTUM as u128) as u64;
            self.epoch_start = timestamp;
        }
        self.last_time = timestamp;
        Ok(())
    }
}

/// Live admission only: callers can retry a future block when local time catches up.
pub fn check_future(timestamp: Option<u64>, now: u64) -> Result<()> {
    if timestamp.is_some_and(|t| t > now.saturating_add(FUTURE_SECONDS)) {
        Err(Error::Timestamp)
    } else {
        Ok(())
    }
}
