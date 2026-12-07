//! Bounded, process-local leases. Only the node owns block contents and payout address.
use crate::{Config, MiningBackend, Node};
use rubik_core::{crypto::hash, Block, Hash};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

pub(crate) const LEASE: Duration = Duration::from_secs(10);
const MAX_JOBS: usize = 4;
const NONCES: u64 = 65_536;

pub(crate) enum Work {
    Issue,
    Check(Hash),
    Cancel(Hash),
    Submit(Hash, u64),
}
#[derive(Debug)]
pub(crate) enum WorkError {
    Conflict(&'static str),
    Capacity,
    Invalid(&'static str),
}
pub(crate) type WorkResult = Result<Value, WorkError>;
struct Job {
    block: Block,
    start: u64,
    end: u64,
    expires: Instant,
}
pub(crate) struct Jobs {
    salt: Vec<u8>,
    sequence: u64,
    next_nonce: u64,
    jobs: HashMap<Hash, Job>,
    pub accepted: u64,
}
impl Default for Jobs {
    fn default() -> Self {
        Self {
            salt: libp2p::identity::Keypair::generate_ed25519()
                .public()
                .encode_protobuf(),
            sequence: 0,
            next_nonce: 0,
            jobs: HashMap::new(),
            accepted: 0,
        }
    }
}
impl Jobs {
    pub fn invalidate(&mut self) {
        self.jobs.clear();
        self.next_nonce = 0;
    }
    fn prune(&mut self, now: Instant) {
        self.jobs.retain(|_, job| job.expires > now);
    }
    fn issue(&mut self, block: Block, now: Instant) -> WorkResult {
        self.prune(now);
        if self.jobs.len() >= MAX_JOBS {
            return Err(WorkError::Capacity);
        }
        let next = self
            .next_nonce
            .checked_add(NONCES)
            .ok_or(WorkError::Conflict("nonce space exhausted"))?;
        let sequence = self
            .sequence
            .checked_add(1)
            .ok_or(WorkError::Conflict("job sequence exhausted"))?;
        let id = hash(&[b"rubik/job/v1", &self.salt, &sequence.to_le_bytes()]);
        let job = Job {
            block,
            start: self.next_nonce,
            end: next - 1,
            expires: now + LEASE,
        };
        self.sequence = sequence;
        self.next_nonce = next;
        let reply = job.describe(id, now);
        self.jobs.insert(id, job);
        Ok(reply)
    }
}
impl Job {
    fn describe(&self, id: Hash, now: Instant) -> Value {
        let mut header = self.block.header.clone();
        header.nonce = self.start;
        let bytes = header.bytes();
        json!({
            "version": 1, "algorithm": "sha256", "job_id": hex::encode(id),
            "parent": hex::encode(header.parent), "height": header.height.to_string(),
            "miner": hex::encode(header.miner), "header_hex": hex::encode(&bytes),
            "nonce_offset": bytes.len() - if header.timestamp.is_some() { 16 } else { 8 },
            "nonce_start": self.start.to_string(), "nonce_end": self.end.to_string(),
            "target": hex::encode(header.target),
            "expires_in_ms": self.expires.saturating_duration_since(now).as_millis().to_string(),
        })
    }
}
impl Node {
    pub(crate) fn work(
        &mut self,
        config: &Config,
        enabled: bool,
        work: Work,
        now: Instant,
    ) -> WorkResult {
        if config.mining_backend != MiningBackend::External || !enabled {
            return Err(WorkError::Conflict("external mining is not enabled"));
        }
        self.jobs.prune(now);
        if matches!(work, Work::Issue) {
            if self.jobs.jobs.len() >= MAX_JOBS {
                return Err(WorkError::Capacity);
            }
            let timestamp = match &self.store.ledger().timing {
                Some(timing) => {
                    let time = self
                        .clock
                        .now()
                        .map_err(|_| WorkError::Conflict("clock unavailable"))?;
                    if time <= timing.last_time {
                        return Err(WorkError::Conflict("waiting for next timestamp"));
                    }
                    Some(time)
                }
                None => None,
            };
            let transfers = self.pool.select(self.store.ledger(), config.miner, 1024);
            let block =
                Block::candidate_at(self.store.ledger(), config.miner, transfers, timestamp)
                    .map_err(|_| WorkError::Conflict("candidate unavailable"))?;
            return self.jobs.issue(block, now);
        }
        let id = match work {
            Work::Check(id) | Work::Cancel(id) | Work::Submit(id, _) => id,
            Work::Issue => unreachable!(),
        };
        let job = self.jobs.jobs.get(&id).ok_or(WorkError::Conflict(
            "job expired, cancelled, consumed or unknown",
        ))?;
        if job.block.header.parent != self.store.ledger().tip {
            return Err(WorkError::Conflict("stale parent"));
        }
        match work {
            Work::Check(_) => {
                if job.block.header.timestamp.is_some() {
                    let time = self
                        .clock
                        .now()
                        .map_err(|_| WorkError::Conflict("clock unavailable"))?;
                    rubik_core::timing::check_future(job.block.header.timestamp, time)
                        .map_err(|_| WorkError::Conflict("job timestamp too far in future"))?;
                }
                Ok(job.describe(id, now))
            }
            Work::Cancel(_) => {
                self.jobs.jobs.remove(&id);
                Ok(json!({"cancelled": true}))
            }
            Work::Submit(_, nonce) => {
                if nonce < job.start || nonce > job.end {
                    return Err(WorkError::Invalid("nonce outside assigned range"));
                }
                let mut block = job.block.clone();
                block.header.nonce = nonce;
                if block.id() > block.header.target {
                    return Err(WorkError::Invalid("invalid proof of work"));
                }
                let id = self
                    .accept(&block)
                    .map_err(|_| WorkError::Conflict("block no longer acceptable"))?;
                self.jobs.accepted += 1;
                Ok(
                    json!({"accepted": true, "block_id": hex::encode(id), "height": block.header.height.to_string()}),
                )
            }
            Work::Issue => unreachable!(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn worker_header_vectors_match_consensus_encoding() {
        for (timestamp, expected, length, offset) in [
            (
                None,
                "9362cd55e19842f393448ae2060b34aaf37d19ad1c40168d6097543264eeb7a9",
                206,
                198,
            ),
            (
                Some(1_800_000_000),
                "5d3a803d9d0e2459871f9e6021d4086296263567a106eb85adcefca75c32f220",
                220,
                204,
            ),
        ] {
            let header = rubik_core::block::Header {
                timestamp,
                chain_id: 7,
                height: 1,
                parent: [1; 32],
                miner: [2; 32],
                transaction_count: 0,
                transaction_root: [3; 32],
                state_root: [4; 32],
                target: [15; 32],
                nonce: 42,
            };
            let bytes = header.bytes();
            assert_eq!(bytes.len(), length);
            assert_eq!(&bytes[offset..offset + 8], &42u64.to_le_bytes());
            assert_eq!(hex::encode(hash(&[&bytes])), expected);
        }
    }
    #[test]
    fn leases_bound_memory_partition_ranges_expire_and_never_reuse_ids() {
        let genesis = rubik_core::Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 7,
            difficulty_bits: 4,
            allocations: vec![],
        };
        let block = Block::candidate(&genesis.ledger().unwrap(), [3; 32], vec![]).unwrap();
        let now = Instant::now();
        let mut jobs = Jobs::default();
        let first = jobs.issue(block.clone(), now).unwrap();
        for i in 1..MAX_JOBS {
            let next = jobs.issue(block.clone(), now).unwrap();
            assert_eq!(next["nonce_start"], (i as u64 * NONCES).to_string());
        }
        assert!(matches!(
            jobs.issue(block.clone(), now),
            Err(WorkError::Capacity)
        ));
        jobs.prune(now + LEASE);
        assert!(jobs.jobs.is_empty());
        jobs.invalidate();
        let second = jobs.issue(block.clone(), now).unwrap();
        assert_ne!(first["job_id"], second["job_id"]);
        assert_ne!(
            first["job_id"],
            Jobs::default().issue(block, now).unwrap()["job_id"]
        );
    }
}
