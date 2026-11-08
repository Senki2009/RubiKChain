//! Local encrypted Ed25519 key files and explicit offline transaction signing.
use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    aead::{Aead, Payload},
    KeyInit, XChaCha20Poly1305, XNonce,
};
use ed25519_dalek::SigningKey;
use rand_core::{OsRng, RngCore};
use rubik_core::{Address, Transaction};
use serde::{Deserialize, Serialize};
use std::{
    fs::OpenOptions,
    io::{Read, Write},
    path::Path,
};
use zeroize::Zeroizing;

pub mod client;
pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const FORMAT: &str = "rubik-wallet/argon2id-xchacha20poly1305/v1";
const MEMORY_KIB: u32 = 65_536;
const ITERATIONS: u32 = 3;

/// Parameters are fixed by format version, never taken from an untrusted file.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KeyFile {
    format: String,
    address: String,
    salt: String,
    nonce: String,
    ciphertext: String,
}
fn bytes<const N: usize>(text: &str) -> Result<[u8; N]> {
    if text.len() != N * 2 {
        return Err("invalid hexadecimal length".into());
    }
    let mut result = [0; N];
    hex::decode_to_slice(text, &mut result)?;
    Ok(result)
}
pub fn address(text: &str) -> Result<Address> {
    bytes(text)
}
pub fn decimal(text: &str) -> Result<u64> {
    if text.is_empty()
        || !text.bytes().all(|c| c.is_ascii_digit())
        || (text.len() > 1 && text.starts_with('0'))
    {
        return Err("expected unsigned decimal integer without leading zeros".into());
    }
    Ok(text.parse()?)
}
fn password_length(password: &[u8]) -> Result<()> {
    if !(12..=1024).contains(&password.len()) {
        return Err("password must be 12..1024 UTF-8 bytes".into());
    }
    Ok(())
}
fn derive(password: &[u8], salt: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    password_length(password)?;
    let params =
        Params::new(MEMORY_KIB, ITERATIONS, 1, Some(32)).map_err(|_| "invalid KDF parameters")?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password, salt, key.as_mut())
        .map_err(|_| "key derivation failed")?;
    Ok(key)
}
fn associated_data(address: &[u8; 32]) -> Vec<u8> {
    let mut aad = FORMAT.as_bytes().to_vec();
    aad.extend_from_slice(address);
    aad
}
impl KeyFile {
    pub fn generate(password: &[u8]) -> Result<Self> {
        password_length(password)?;
        let mut seed = Zeroizing::new([0u8; 32]);
        let mut salt = [0u8; 16];
        let mut nonce = [0u8; 24];
        OsRng.try_fill_bytes(seed.as_mut())?;
        OsRng.try_fill_bytes(&mut salt)?;
        OsRng.try_fill_bytes(&mut nonce)?;
        let signing = SigningKey::from_bytes(&seed);
        let address = signing.verifying_key().to_bytes();
        let key = derive(password, &salt)?;
        let ciphertext = XChaCha20Poly1305::new_from_slice(key.as_ref())
            .map_err(|_| "cipher initialization failed")?
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: seed.as_ref(),
                    aad: &associated_data(&address),
                },
            )
            .map_err(|_| "encryption failed")?;
        Ok(Self {
            format: FORMAT.into(),
            address: hex::encode(address),
            salt: hex::encode(salt),
            nonce: hex::encode(nonce),
            ciphertext: hex::encode(ciphertext),
        })
    }
    pub fn public_address(&self) -> Result<Address> {
        self.validate()?;
        address(&self.address)
    }
    fn validate(&self) -> Result<()> {
        if self.format != FORMAT {
            return Err("unsupported wallet format".into());
        }
        bytes::<32>(&self.address)?;
        bytes::<16>(&self.salt)?;
        bytes::<24>(&self.nonce)?;
        bytes::<48>(&self.ciphertext)?;
        Ok(())
    }
    pub fn unlock(&self, password: &[u8]) -> Result<SigningKey> {
        self.validate()?;
        let address = address(&self.address)?;
        let key = derive(password, &bytes::<16>(&self.salt)?)?;
        let cipher = XChaCha20Poly1305::new_from_slice(key.as_ref())
            .map_err(|_| "cipher initialization failed")?;
        let plain = Zeroizing::new(
            cipher
                .decrypt(
                    XNonce::from_slice(&bytes::<24>(&self.nonce)?),
                    Payload {
                        msg: &bytes::<48>(&self.ciphertext)?,
                        aad: &associated_data(&address),
                    },
                )
                .map_err(|_| "wrong password or damaged wallet")?,
        );
        let seed: &[u8; 32] = plain
            .as_slice()
            .try_into()
            .map_err(|_| "invalid key length")?;
        let signing = SigningKey::from_bytes(seed);
        if signing.verifying_key().to_bytes() != address {
            return Err("wallet address mismatch".into());
        }
        Ok(signing)
    }
    pub fn load(path: &Path) -> Result<Self> {
        let result: Self = serde_json::from_slice(&read_bounded(path, 4096)?)?;
        result.validate()?;
        Ok(result)
    }
    pub fn save_new(&self, path: &Path) -> Result<()> {
        self.validate()?;
        write_new(path, &serde_json::to_vec_pretty(self)?)
    }
}
pub fn read_bounded(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(limit + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err("file exceeds size limit".into());
    }
    Ok(bytes)
}
/// Exclusive creation, no symlink following through an existing final path.
/// Unix requests mode 0600; Windows inherits its parent directory ACL.
pub fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

/// HTTP representation: integer strings and hex, identical to node API v1.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SignedTransfer {
    pub chain_id: String,
    pub sender: String,
    pub recipient: String,
    pub amount: String,
    pub fee: String,
    pub nonce: String,
    pub signature: String,
}

/// Unsigned browser export. Genesis is displayed context, not part of tx/v1 signature.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TransferRequest {
    pub format: String,
    pub genesis: String,
    pub chain_id: String,
    pub sender: String,
    pub recipient: String,
    pub amount: String,
    pub fee: String,
    pub nonce: String,
}
impl TransferRequest {
    pub fn load(path: &Path) -> Result<Self> {
        let request: Self = serde_json::from_slice(&read_bounded(path, 4096)?)?;
        request.validate()?;
        Ok(request)
    }
    pub fn validate(&self) -> Result<()> {
        if self.format != "rubik-transfer-request-v1" {
            return Err("unsupported transfer request".into());
        }
        address(&self.genesis)?;
        address(&self.sender)?;
        address(&self.recipient)?;
        decimal(&self.chain_id)?;
        decimal(&self.nonce)?;
        let amount = decimal(&self.amount)?;
        let fee = decimal(&self.fee)?;
        if amount == 0 || fee == 0 || amount.checked_add(fee).is_none() {
            return Err("positive amount/fee and a non-overflowing total are required".into());
        }
        Ok(())
    }
    pub fn sign(&self, key: &SigningKey) -> Result<SignedTransfer> {
        self.validate()?;
        if address(&self.sender)? != key.verifying_key().to_bytes() {
            return Err("request sender does not match wallet".into());
        }
        Ok(SignedTransfer::from(&Transaction::sign(
            key,
            decimal(&self.chain_id)?,
            address(&self.recipient)?,
            decimal(&self.amount)?,
            decimal(&self.fee)?,
            decimal(&self.nonce)?,
        )))
    }
}
impl From<&Transaction> for SignedTransfer {
    fn from(tx: &Transaction) -> Self {
        Self {
            chain_id: tx.chain_id.to_string(),
            sender: hex::encode(tx.sender),
            recipient: hex::encode(tx.recipient),
            amount: tx.amount.to_string(),
            fee: tx.fee.to_string(),
            nonce: tx.nonce.to_string(),
            signature: hex::encode(&tx.signature),
        }
    }
}
impl SignedTransfer {
    pub fn transaction(&self) -> Result<Transaction> {
        let tx = Transaction {
            chain_id: decimal(&self.chain_id)?,
            sender: address(&self.sender)?,
            recipient: address(&self.recipient)?,
            amount: decimal(&self.amount)?,
            fee: decimal(&self.fee)?,
            nonce: decimal(&self.nonce)?,
            signature: bytes::<64>(&self.signature)?.to_vec(),
        };
        tx.amount
            .checked_add(tx.fee)
            .ok_or("amount plus fee overflow")?;
        tx.verify(tx.chain_id)?;
        Ok(tx)
    }
    pub fn load(path: &Path) -> Result<Self> {
        let tx: Self = serde_json::from_slice(&read_bounded(path, 4096)?)?;
        tx.transaction()?;
        Ok(tx)
    }
}
