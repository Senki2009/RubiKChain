//! Bounded, non-retrying node client. Remote replies are observations, not proofs.
use crate::{address, decimal, Result, SignedTransfer};
use reqwest::{
    blocking::{Client, Response},
    redirect::Policy,
    Url,
};
use serde_json::Value;
use std::{io::Read, time::Duration};

pub struct NodeClient {
    client: Client,
    base: Url,
}
impl NodeClient {
    pub fn new(origin: &str) -> Result<Self> {
        let base = Url::parse(origin)?;
        let loopback = base.host_str().is_some_and(|host| {
            host == "localhost"
                || host
                    .trim_matches(['[', ']'])
                    .parse::<std::net::IpAddr>()
                    .is_ok_and(|ip| ip.is_loopback())
        });
        if !(base.scheme() == "https" || (base.scheme() == "http" && loopback))
            || !base.username().is_empty()
            || base.password().is_some()
            || base.path() != "/"
            || base.query().is_some()
            || base.fragment().is_some()
        {
            return Err(
                "node URL must be an origin: HTTPS, or HTTP on loopback; no credentials/path/query"
                    .into(),
            );
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(5))
            .connect_timeout(Duration::from_secs(2))
            .redirect(Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .build()?;
        Ok(Self { client, base })
    }
    fn decode(response: Response) -> Result<Value> {
        if !response.status().is_success() {
            return Err(format!(
                "node returned HTTP {}; transaction may be absent, rejected or unavailable",
                response.status().as_u16()
            )
            .into());
        }
        let mut body = Vec::new();
        response.take(65_537).read_to_end(&mut body)?;
        if body.len() > 65_536 {
            return Err("node response exceeds 64 KiB".into());
        }
        Ok(serde_json::from_slice(&body)?)
    }
    fn get(&self, path: &str) -> Result<Value> {
        Self::decode(self.client.get(self.base.join(path)?).send()?)
    }
    pub fn balance(&self, account: &str) -> Result<Value> {
        let account = hex::encode(address(account)?);
        let value = self.get(&format!("v1/accounts/{account}"))?;
        if text(&value, "address")? != account {
            return Err("node returned another account".into());
        }
        decimal(text(&value, "balance")?)?;
        decimal(text(&value, "nonce")?)?;
        if !value["exists"].is_boolean() {
            return Err("invalid account response".into());
        }
        snapshot(&value)?;
        Ok(value)
    }
    pub fn send(&self, transfer: &SignedTransfer) -> Result<Value> {
        let tx = transfer.transaction()?;
        let status = self.get("v1/status")?;
        if decimal(text(&status, "chain_id")?)? != tx.chain_id {
            return Err("node chain ID does not match signed transaction".into());
        }
        let response=self.client.post(self.base.join("v1/transactions")?).json(transfer).send()
            .map_err(|_| "submission connection failed; outcome unknown: query the transaction ID before retrying")?;
        if response.status() != reqwest::StatusCode::ACCEPTED {
            return Err(format!(
                "submission returned HTTP {}; query the transaction ID before retrying",
                response.status().as_u16()
            )
            .into());
        }
        let value = Self::decode(response)?;
        if text(&value, "id")? != hex::encode(tx.id()) || text(&value, "status")? != "pending" {
            return Err(
                "invalid submission receipt; query the locally computed transaction ID".into(),
            );
        }
        Ok(value)
    }
    pub fn transaction(&self, id: &str) -> Result<Value> {
        let id = hex::encode(address(id)?);
        let value = self.get(&format!("v1/transactions/{id}"))?;
        snapshot(&value)?;
        let mut raw = value["transaction"].clone();
        let claimed = raw
            .as_object_mut()
            .ok_or("invalid transaction response")?
            .remove("id")
            .ok_or("missing transaction ID")?;
        let signed: SignedTransfer = serde_json::from_value(raw)?;
        if claimed.as_str() != Some(&id) || hex::encode(signed.transaction()?.id()) != id {
            return Err("node transaction ID mismatch".into());
        }
        match text(&value, "status")? {
            "pending" => {}
            "confirmed" => {
                address(text(&value, "block")?)?;
                let height = decimal(text(&value, "height")?)?;
                let tip = decimal(text(&value, "tip_height")?)?;
                let confirmations = decimal(text(&value, "confirmations")?)?;
                if height == 0
                    || tip.checked_sub(height).and_then(|n| n.checked_add(1)) != Some(confirmations)
                {
                    return Err("invalid confirmation count".into());
                }
            }
            _ => return Err("invalid transaction status".into()),
        }
        Ok(value)
    }
}
fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value[key]
        .as_str()
        .ok_or_else(|| format!("invalid response field: {key}").into())
}
fn snapshot(value: &Value) -> Result<()> {
    address(text(value, "tip")?)?;
    decimal(text(value, "tip_height")?)?;
    Ok(())
}
