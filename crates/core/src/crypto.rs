use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha256};

pub type Hash = [u8; 32];
pub type Address = [u8; 32];

pub fn hash(parts: &[&[u8]]) -> Hash {
    let mut h = Sha256::new();
    for part in parts {
        h.update(part);
    }
    h.finalize().into()
}

pub fn verify(key: &Address, message: &[u8], signature: &[u8]) -> crate::Result<()> {
    let key = VerifyingKey::from_bytes(key).map_err(|_| crate::Error::Signature)?;
    let signature = Signature::from_slice(signature).map_err(|_| crate::Error::Signature)?;
    key.verify_strict(message, &signature)
        .map_err(|_| crate::Error::Signature)
}

pub fn merkle_root(ids: &[Hash]) -> Hash {
    if ids.is_empty() {
        return hash(&[b"aether/empty/v0"]);
    }
    let mut level: Vec<Hash> = ids
        .iter()
        .map(|id| hash(&[b"aether/leaf/v0", id]))
        .collect();
    while level.len() > 1 {
        level = level
            .chunks(2)
            .map(|pair| {
                hash(&[
                    b"aether/branch/v0",
                    &pair[0],
                    pair.get(1).unwrap_or(&pair[0]),
                ])
            })
            .collect();
    }
    level[0]
}
