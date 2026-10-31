//! Fixed-difficulty PoW. Hashes and targets are big-endian integers.
use crate::{Error, Hash, Result};

pub fn target(bits: u8) -> Result<Hash> {
    if !(1..=24).contains(&bits) {
        return Err(Error::Difficulty);
    }
    let mut target = [255; 32];
    for bit in 0..bits {
        target[(bit / 8) as usize] &= !(0x80 >> (bit % 8));
    }
    Ok(target)
}

/// For target = 2^(256-bits)-1, floor(2^256/(target+1)) = 2^bits.
pub fn work(bits: u8) -> Result<u128> {
    target(bits)?;
    Ok(1u128 << bits)
}
