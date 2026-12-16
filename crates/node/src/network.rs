//! Bounded pull-based propagation over authenticated libp2p streams.
use super::{Node, Status};
use futures::StreamExt;
use libp2p::{
    connection_limits, mdns, noise,
    request_response::{self, ProtocolSupport},
    swarm::{dial_opts::DialOpts, SwarmEvent},
    tcp, yamux, Multiaddr, PeerId, StreamProtocol, Swarm, SwarmBuilder,
};
use rubik_core::{Block, Genesis, Hash, Transaction};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

const MAX_BLOCKS: usize = 16;
const MAX_TRANSACTIONS: usize = 16;
const MAX_LOCATOR: usize = 128;
const BLOCK_BUDGET: usize = 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NetworkConfig {
    #[serde(default)]
    pub identity_file: Option<String>,
    pub listen: String,
    pub bootstrap: Vec<String>,
    pub mdns: bool,
    pub sync_ms: u64,
    pub max_peers: u32,
}
impl NetworkConfig {
    pub fn validate(&self) -> Result<(), String> {
        if !(100..=60_000).contains(&self.sync_ms)
            || self
                .identity_file
                .as_ref()
                .is_some_and(|path| path.is_empty())
            || !(1..=32).contains(&self.max_peers)
            || self.bootstrap.len() > 32
        {
            return Err("invalid network limits".into());
        }
        self.listen
            .parse::<Multiaddr>()
            .map_err(|e| e.to_string())?;
        for seed in &self.bootstrap {
            seed.parse::<Multiaddr>().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    genesis: Hash,
    locator: Vec<Hash>,
    tx_offset: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Response {
    genesis: Hash,
    anchor: Hash,
    blocks: Vec<Block>,
    transactions: Vec<Transaction>,
    next_tx_offset: usize,
}

mod composite {
    // libp2p's derive wraps uninhabited connection-limit events. Rust 1.100
    // diagnoses these generated conversions. Keep the exception inside this
    // macro-only module; handwritten networking code retains the lint.
    #![allow(unreachable_code)]
    use super::{connection_limits, mdns, request_response, Request, Response};
    use libp2p::swarm::{behaviour::toggle::Toggle, NetworkBehaviour};

    #[derive(NetworkBehaviour)]
    pub(crate) struct Behaviour {
        pub(super) exchange: request_response::json::Behaviour<Request, Response>,
        pub(super) discovery: Toggle<mdns::tokio::Behaviour>,
        pub(super) limits: connection_limits::Behaviour,
    }
}
use composite::{Behaviour, BehaviourEvent};

struct Peer {
    checked: bool,
    cursor: Option<Hash>,
    tx_offset: usize,
    last_sync: Instant,
    window: Instant,
    requests: u32,
    dial_address: Option<Multiaddr>,
}

pub(crate) struct Network {
    swarm: Swarm<Behaviour>,
    genesis: Hash,
    seeds: Vec<Multiaddr>,
    peers: HashMap<PeerId, Peer>,
    pending: HashMap<request_response::OutboundRequestId, (PeerId, Request)>,
    bans: HashMap<PeerId, Instant>,
    last_dial: Instant,
    sync_interval: Duration,
    rejected: u64,
    max_peers: usize,
    fatal_error: Option<String>,
}

impl Network {
    pub(crate) fn new(config: &NetworkConfig, genesis: &Genesis) -> Result<Self, String> {
        config.validate()?;
        let key = crate::identity::load_or_create(config.identity_file.as_deref())?;
        let peer_id = PeerId::from(key.public());
        let codec = request_response::json::codec::Codec::<Request, Response>::default()
            .set_request_size_maximum(32 * 1024)
            .set_response_size_maximum(2 * 1024 * 1024);
        let exchange = request_response::Behaviour::with_codec(
            codec,
            [(StreamProtocol::new("/rubik/sync/1"), ProtocolSupport::Full)],
            request_response::Config::default()
                .with_request_timeout(Duration::from_secs(5))
                .with_max_concurrent_streams(4),
        );
        let discovery = if config.mdns {
            Some(
                mdns::tokio::Behaviour::new(mdns::Config::default(), peer_id)
                    .map_err(|e| e.to_string())?,
            )
        } else {
            None
        };
        let limits = connection_limits::Behaviour::new(
            connection_limits::ConnectionLimits::default()
                .with_max_established(Some(config.max_peers))
                .with_max_established_per_peer(Some(1))
                .with_max_pending_incoming(Some(8))
                .with_max_pending_outgoing(Some(8)),
        );
        let behaviour = Behaviour {
            exchange,
            discovery: discovery.into(),
            limits,
        };
        let mut swarm = SwarmBuilder::with_existing_identity(key)
            .with_tokio()
            .with_tcp(
                tcp::Config::default().nodelay(true),
                noise::Config::new,
                yamux::Config::default,
            )
            .map_err(|e| e.to_string())?
            .with_behaviour(|_| behaviour)
            .unwrap_or_else(|never| match never {})
            .with_swarm_config(|c| {
                c.with_idle_connection_timeout(Duration::from_secs(120))
                    .with_max_negotiating_inbound_streams(8)
            })
            .build();
        swarm
            .listen_on(
                config
                    .listen
                    .parse::<Multiaddr>()
                    .map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        Ok(Self {
            swarm,
            genesis: genesis.ledger().map_err(|e| e.to_string())?.tip,
            seeds: config
                .bootstrap
                .iter()
                .map(|s| {
                    s.parse()
                        .map_err(|e: libp2p::multiaddr::Error| e.to_string())
                })
                .collect::<Result<_, _>>()?,
            peers: HashMap::new(),
            pending: HashMap::new(),
            bans: HashMap::new(),
            last_dial: Instant::now() - Duration::from_secs(5),
            sync_interval: Duration::from_millis(config.sync_ms),
            rejected: 0,
            max_peers: config.max_peers as usize,
            fatal_error: None,
        })
    }

    pub(crate) async fn next(&mut self) -> SwarmEvent<BehaviourEvent> {
        self.swarm.select_next_some().await
    }
    pub(crate) fn take_error(&mut self) -> Option<String> {
        self.fatal_error.take()
    }
    pub(crate) fn decorate(&self, status: &mut Status) {
        status.peers = self.peers.values().filter(|p| p.checked).count();
        status.listen_addresses = self.swarm.listeners().map(ToString::to_string).collect();
        status.peer_id = Some(self.swarm.local_peer_id().to_string());
        status.rejected_messages = self.rejected;
    }
    fn reject(&mut self, peer: PeerId, reason: &str) {
        self.rejected = self.rejected.saturating_add(1);
        tracing::warn!(event="peer_rejected", %peer, reason);
        if self.bans.len() < 256 {
            self.bans
                .insert(peer, Instant::now() + Duration::from_secs(30));
        }
        self.peers.remove(&peer);
        self.pending.retain(|_, (id, _)| *id != peer);
        let _ = self.swarm.disconnect_peer_id(peer);
    }

    pub(crate) fn maintain(&mut self, node: &Node) {
        let now = Instant::now();
        self.bans.retain(|_, until| *until > now);
        if now.duration_since(self.last_dial) >= Duration::from_secs(2) {
            self.last_dial = now;
            for address in &self.seeds {
                if self.peers.len() >= self.max_peers {
                    break;
                }
                if !self.peers.values().any(|p| {
                    p.dial_address
                        .as_ref()
                        .is_some_and(|a| same_address(a, address))
                }) {
                    let _ = self.swarm.dial(outbound_dial(address.clone()));
                }
            }
        }
        let locator = locator(node);
        for (id, peer) in &mut self.peers {
            if now.duration_since(peer.last_sync) < self.sync_interval
                || self.pending.values().any(|(p, _)| p == id)
            {
                continue;
            }
            let mut loc = locator.clone();
            if let Some(cursor) = peer.cursor {
                if node.store.state_at(&cursor).is_some() && !loc.contains(&cursor) {
                    loc.insert(0, cursor);
                }
            }
            let request = Request {
                genesis: self.genesis,
                locator: loc,
                tx_offset: peer.tx_offset,
            };
            let request_id = self
                .swarm
                .behaviour_mut()
                .exchange
                .send_request(id, request.clone());
            self.pending.insert(request_id, (*id, request));
            peer.last_sync = now;
        }
    }

    pub(crate) fn on_event(&mut self, event: SwarmEvent<BehaviourEvent>, node: &mut Node) {
        match event {
            SwarmEvent::NewListenAddr { address, .. } => {
                tracing::info!(event="p2p_listening", %address, peer=%self.swarm.local_peer_id())
            }
            SwarmEvent::ConnectionEstablished {
                peer_id, endpoint, ..
            } => {
                if self.bans.contains_key(&peer_id) {
                    let _ = self.swarm.disconnect_peer_id(peer_id);
                    return;
                }
                let address = if endpoint.is_dialer() {
                    Some(endpoint.get_remote_address().clone())
                } else {
                    None
                };
                self.peers.entry(peer_id).or_insert(Peer {
                    checked: false,
                    cursor: None,
                    tx_offset: 0,
                    last_sync: Instant::now() - self.sync_interval,
                    window: Instant::now(),
                    requests: 0,
                    dial_address: address,
                });
            }
            SwarmEvent::ConnectionClosed {
                peer_id,
                num_established: 0,
                ..
            } => {
                self.peers.remove(&peer_id);
                self.pending.retain(|_, (id, _)| *id != peer_id);
            }
            SwarmEvent::Behaviour(BehaviourEvent::Discovery(mdns::Event::Discovered(peers))) => {
                for (id, address) in peers.into_iter().take(self.max_peers) {
                    if self.peers.len() >= self.max_peers {
                        break;
                    }
                    if !self.bans.contains_key(&id) && !self.swarm.is_connected(&id) {
                        let _ = self.swarm.dial(outbound_dial(
                            address.with(libp2p::multiaddr::Protocol::P2p(id)),
                        ));
                    }
                }
            }
            SwarmEvent::Behaviour(BehaviourEvent::Exchange(request_response::Event::Message {
                peer,
                message,
                ..
            })) => match message {
                request_response::Message::Request {
                    request, channel, ..
                } => {
                    let Some(info) = self.peers.get_mut(&peer) else {
                        return;
                    };
                    if info.window.elapsed() >= Duration::from_secs(1) {
                        info.window = Instant::now();
                        info.requests = 0;
                    }
                    info.requests += 1;
                    if info.requests > 16 {
                        self.reject(peer, "request rate exceeded");
                        return;
                    }
                    if request.genesis != self.genesis
                        || request.locator.is_empty()
                        || request.locator.len() > MAX_LOCATOR
                        || request.tx_offset > 4096
                    {
                        self.reject(peer, "wrong genesis or invalid request bounds");
                        return;
                    }
                    match serve(node, self.genesis, &request) {
                        Ok(response) => {
                            if let Some(info) = self.peers.get_mut(&peer) {
                                info.checked = true;
                            }
                            let _ = self
                                .swarm
                                .behaviour_mut()
                                .exchange
                                .send_response(channel, response);
                        }
                        Err(reason) => self.reject(peer, reason),
                    }
                }
                request_response::Message::Response {
                    request_id,
                    response,
                } => {
                    let Some((expected_peer, request)) = self.pending.remove(&request_id) else {
                        return;
                    };
                    if peer != expected_peer {
                        self.reject(peer, "unexpected responder");
                        return;
                    }
                    match consume(node, self.genesis, &request, &response) {
                        Ok(cursor) => {
                            if let Some(info) = self.peers.get_mut(&peer) {
                                info.checked = true;
                                info.cursor = Some(cursor);
                                info.tx_offset = response.next_tx_offset;
                            }
                        }
                        Err(reason) => self.reject(peer, &reason),
                    }
                }
            },
            SwarmEvent::Behaviour(BehaviourEvent::Exchange(
                request_response::Event::OutboundFailure { request_id, .. },
            )) => {
                self.pending.remove(&request_id);
            }
            SwarmEvent::Behaviour(BehaviourEvent::Exchange(
                request_response::Event::InboundFailure { peer, .. },
            )) => self.reject(peer, "invalid or timed-out stream"),
            SwarmEvent::ListenerError { error, .. } => {
                tracing::error!(event="listener_error", %error)
            }
            SwarmEvent::ListenerClosed {
                reason: Err(error), ..
            } => {
                self.fatal_error = Some(format!("P2P listener closed: {error}"));
            }
            _ => {}
        }
    }
}

fn outbound_dial(address: Multiaddr) -> DialOpts {
    // Reusing the listening port can make reconnects fail with AddrInUse on
    // Windows while the previous TCP tuple is still reserved. This node does not
    // implement hole punching; use a fresh ephemeral port for outbound sockets.
    DialOpts::unknown_peer_id()
        .address(address)
        .allocate_new_port()
        .build()
}

fn same_address(a: &Multiaddr, b: &Multiaddr) -> bool {
    let strip = |address: &Multiaddr| {
        address
            .iter()
            .filter(|p| !matches!(p, libp2p::multiaddr::Protocol::P2p(_)))
            .collect::<Multiaddr>()
    };
    strip(a) == strip(b)
}

fn locator(node: &Node) -> Vec<Hash> {
    let ledger = node.store.ledger();
    let mut height = ledger.height;
    let mut step = 1u64;
    let mut hashes = vec![];
    while height > 0 {
        if let Ok(Some(block)) = node.store.block(height) {
            hashes.push(block.id());
        }
        height = height.saturating_sub(step);
        if hashes.len() > 8 {
            step = step.saturating_mul(2);
        }
    }
    // Genesis is reached through the ancestry (ledger.tip at height zero).
    let mut root = ledger.tip;
    while let Some(block) = node.store.block_by_hash(&root) {
        root = block.header.parent;
    }
    hashes.push(root);
    hashes
}

fn serve(node: &Node, genesis: Hash, request: &Request) -> Result<Response, &'static str> {
    let anchor = request
        .locator
        .iter()
        .find(|id| {
            if **id == genesis {
                return true;
            }
            let Some(state) = node.store.state_at(id) else {
                return false;
            };
            node.store
                .block(state.height)
                .ok()
                .flatten()
                .is_some_and(|b| b.id() == **id)
        })
        .copied()
        .ok_or("no shared ancestor")?;
    let height = node.store.state_at(&anchor).ok_or("missing anchor")?.height;
    let mut blocks = vec![];
    let mut bytes = 0usize;
    for next in height.saturating_add(1)..=node.store.ledger().height {
        if blocks.len() >= MAX_BLOCKS {
            break;
        }
        let block = node
            .store
            .block(next)
            .map_err(|_| "storage read failed")?
            .ok_or("missing canonical block")?;
        let size = serde_json::to_vec(&block)
            .map_err(|_| "encoding failed")?
            .len();
        if size > BLOCK_BUDGET.saturating_sub(bytes) {
            break;
        }
        bytes += size;
        blocks.push(block);
    }
    let offset = if request.tx_offset >= node.pool.len() {
        0
    } else {
        request.tx_offset
    };
    let transactions = node.pool.page(offset, MAX_TRANSACTIONS);
    let next = offset + transactions.len();
    Ok(Response {
        genesis,
        anchor,
        blocks,
        transactions,
        next_tx_offset: if next >= node.pool.len() { 0 } else { next },
    })
}

fn consume(
    node: &mut Node,
    genesis: Hash,
    request: &Request,
    response: &Response,
) -> Result<Hash, String> {
    if response.genesis != genesis
        || !request.locator.contains(&response.anchor)
        || response.blocks.len() > MAX_BLOCKS
        || response.transactions.len() > MAX_TRANSACTIONS
        || response.next_tx_offset > 4096
    {
        return Err("invalid response identity or bounds".into());
    }
    let mut parent = response.anchor;
    for block in &response.blocks {
        if block.header.parent != parent {
            return Err("noncontiguous block batch".into());
        }
        if node.store.state_at(&parent).is_none() {
            return Err("unknown response anchor".into());
        }
        if node.store.block_by_hash(&block.id()).is_none() {
            node.accept(block)?;
        }
        parent = block.id();
    }
    for tx in &response.transactions {
        tx.verify(node.store.ledger().chain_id)
            .map_err(|e| e.to_string())?;
        if serde_json::to_vec(tx).map_err(|e| e.to_string())?.len() > 4096 {
            return Err("oversized transaction".into());
        }
        // Stale nonce, full pool and missing pending predecessor are not peer faults.
        if node.pool.insert(tx.clone(), node.store.ledger()).is_ok() {
            node.candidate = None;
        }
    }
    Ok(parent)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rubik_core::mempool::Mempool;

    #[tokio::test]
    async fn codec_rejects_oversized_and_malformed_frames() {
        use request_response::Codec;
        let mut codec = request_response::json::codec::Codec::<Request, Response>::default()
            .set_request_size_maximum(32 * 1024)
            .set_response_size_maximum(2 * 1024 * 1024);
        let protocol = StreamProtocol::new("/rubik/sync/1");
        for bytes in [b"not json".to_vec(), vec![b'['; 32 * 1024 + 1]] {
            assert!(codec
                .read_request(&protocol, &mut futures::io::Cursor::new(bytes))
                .await
                .is_err());
        }
        assert!(codec
            .read_response(
                &protocol,
                &mut futures::io::Cursor::new(vec![b'['; 2 * 1024 * 1024 + 1])
            )
            .await
            .is_err());
        let wrong_field = br#"{"genesis":[],"locator":[],"tx_offset":0,"unknown":true}"#;
        assert!(codec
            .read_request(&protocol, &mut futures::io::Cursor::new(wrong_field))
            .await
            .is_err());
    }

    #[test]
    fn response_validation_rejects_work_ancestry_and_genesis_tampering() {
        let dir = tempfile::tempdir().unwrap();
        let genesis = Genesis {
            timing: None,
            monetary_policy: None,
            chain_id: 9,
            difficulty_bits: 4,
            allocations: vec![],
        };
        let store =
            rubik_storage::ChainStore::open(dir.path().join("node.redb"), &genesis).unwrap();
        let root = store.ledger().tip;
        let mut node = Node {
            clock: crate::clock::Clock::default(),
            jobs: crate::mining_jobs::Jobs::default(),
            metrics: crate::mining_metrics::MiningMetrics::new(false),
            store,
            pool: Mempool::new(10, 100_000),
            candidate: None,
        };
        let request = Request {
            genesis: root,
            locator: vec![root],
            tx_offset: 0,
        };
        let mut block = Block::candidate(node.store.ledger(), [3; 32], vec![]).unwrap();
        block.mine(100_000).unwrap();
        let valid = Response {
            genesis: root,
            anchor: root,
            blocks: vec![block],
            transactions: vec![],
            next_tx_offset: 0,
        };
        let mut bad = valid.clone();
        bad.genesis = [0; 32];
        assert!(consume(&mut node, root, &request, &bad).is_err());
        bad = valid.clone();
        bad.blocks[0].header.parent = [0; 32];
        assert!(consume(&mut node, root, &request, &bad).is_err());
        bad = valid.clone();
        bad.blocks[0].header.target = [255; 32];
        assert!(consume(&mut node, root, &request, &bad).is_err());
        bad = valid.clone();
        bad.blocks = vec![bad.blocks[0].clone(); 17];
        assert!(consume(&mut node, root, &request, &bad).is_err());
        assert_eq!(node.store.ledger().height, 0);
        consume(&mut node, root, &request, &valid).unwrap();
        assert_eq!(node.store.ledger().height, 1);
    }
}
