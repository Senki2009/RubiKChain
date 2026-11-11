use rubik_core::Transaction;
use rubik_wallet::{
    address, client::NodeClient, decimal, write_new, KeyFile, Result, SignedTransfer,
    TransferRequest,
};
use std::io::Read;
use std::path::Path;
use zeroize::Zeroizing;

const USAGE:&str="rubik-wallet create <wallet.rubik-wallet> [--password-stdin]\n  address <wallet.rubik-wallet>\n  balance <node-url> <address>\n  sign <wallet> <chain-id> <recipient> <amount> <fee> <nonce> <signed.json>\n  sign-request <wallet> <request.json> <signed.json>\n  inspect <signed.json>\n  send <node-url> <signed.json>\n  status <node-url> <transaction-id>";
fn password(prompt: &str) -> Result<Zeroizing<String>> {
    Ok(Zeroizing::new(rpassword::prompt_password(prompt)?))
}
fn run() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["--help"] | ["help"] => {
            println!("{USAGE}");
        }
        ["create", file, "--password-stdin"] => {
            if Path::new(file).exists() {
                return Err("destination already exists".into());
            }
            // Exact UTF-8 bytes, no trimming. Never accept passwords in argv or logs.
            let mut secret = Zeroizing::new(Vec::new());
            std::io::stdin().take(1025).read_to_end(&mut secret)?;
            std::str::from_utf8(&secret)?;
            let wallet = KeyFile::generate(&secret)?;
            wallet.unlock(&secret)?;
            wallet.save_new(Path::new(file))?;
            println!("{}", hex::encode(wallet.public_address()?));
        }
        ["create", file] => {
            if Path::new(file).exists() {
                return Err("destination already exists".into());
            }
            let secret = password("New wallet password (12+ bytes): ")?;
            let confirm = password("Repeat password: ")?;
            if *secret != *confirm {
                return Err("passwords do not match".into());
            }
            let wallet = KeyFile::generate(secret.as_bytes())?;
            wallet.save_new(Path::new(file))?;
            println!("{}", hex::encode(wallet.public_address()?));
            eprintln!("Encrypted wallet created. Back up this file and password separately; there is no recovery service.");
        }
        ["address", file] => {
            eprintln!("Public metadata only; password authentication is performed when signing.");
            println!(
                "{}",
                hex::encode(KeyFile::load(Path::new(file))?.public_address()?)
            );
        }
        ["balance", node, account] => println!(
            "{}",
            serde_json::to_string_pretty(&NodeClient::new(node)?.balance(account)?)?
        ),
        ["sign", file, chain, recipient, amount, fee, nonce, output] => {
            let (chain, recipient, amount, fee, nonce) = (
                decimal(chain)?,
                address(recipient)?,
                decimal(amount)?,
                decimal(fee)?,
                decimal(nonce)?,
            );
            if amount == 0 || fee == 0 || amount.checked_add(fee).is_none() {
                return Err("positive amount/fee and a non-overflowing total are required".into());
            }
            if Path::new(output).exists() {
                return Err("output already exists".into());
            }
            let wallet = KeyFile::load(Path::new(file))?;
            eprintln!(
                "Sign chain={} sender={} recipient={} amount={} fee={} nonce={}",
                chain,
                hex::encode(wallet.public_address()?),
                hex::encode(recipient),
                amount,
                fee,
                nonce
            );
            let secret = password("Wallet password to sign this transfer: ")?;
            let key = wallet.unlock(secret.as_bytes())?;
            let tx = Transaction::sign(&key, chain, recipient, amount, fee, nonce);
            let signed = SignedTransfer::from(&tx);
            signed.transaction()?;
            write_new(Path::new(output), &serde_json::to_vec_pretty(&signed)?)?;
            println!("{}", hex::encode(tx.id()));
            eprintln!("Signed locally, not broadcast. The signed file authorizes this transfer on its chain.");
        }
        ["sign-request", file, request, output] => {
            let request = TransferRequest::load(Path::new(request))?;
            if Path::new(output).exists() {
                return Err("output already exists".into());
            }
            let wallet = KeyFile::load(Path::new(file))?;
            if wallet.public_address()? != address(&request.sender)? {
                return Err("request sender does not match wallet".into());
            }
            eprintln!(
                "Review request (amount and fee are atomic units):\n{}",
                serde_json::to_string_pretty(&request)?
            );
            eprintln!("Genesis is context only: tx/v1 signs chain ID, not genesis. Verify recipient, amounts and intended network independently.");
            let secret = password("Wallet password to sign this transfer: ")?;
            let signed = request.sign(&wallet.unlock(secret.as_bytes())?)?;
            write_new(Path::new(output), &serde_json::to_vec_pretty(&signed)?)?;
            println!("{}", hex::encode(signed.transaction()?.id()));
            eprintln!("Signed locally, not broadcast.");
        }
        ["inspect", file] => {
            let signed = SignedTransfer::load(Path::new(file))?;
            let mut value = serde_json::to_value(&signed)?;
            value["id"] = serde_json::json!(hex::encode(signed.transaction()?.id()));
            println!("{}", serde_json::to_string_pretty(&value)?);
        }
        ["send", node, file] => {
            let signed = SignedTransfer::load(Path::new(file))?;
            eprintln!(
                "Transaction ID: {}",
                hex::encode(signed.transaction()?.id())
            );
            println!(
                "{}",
                serde_json::to_string_pretty(&NodeClient::new(node)?.send(&signed)?)?
            );
            eprintln!("Accepted into mempool, not confirmed. Check status; no automatic retry.");
        }
        ["status", node, id] => {
            println!(
                "{}",
                serde_json::to_string_pretty(&NodeClient::new(node)?.transaction(id)?)?
            );
            eprintln!("Node observation, not an independent inclusion proof. PoW confirmations can change after a reorganization.");
        }
        _ => return Err(USAGE.into()),
    }
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        eprintln!("Error: {error}");
        std::process::exit(1);
    }
}
