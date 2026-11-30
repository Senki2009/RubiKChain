//! Loopback-only HTTP adapter. Consensus and account reads remain in the node actor.
use crate::{Command, Handle, Node};
use axum::{
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use rubik_core::{Block, Hash, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    net::TcpListener,
    sync::{oneshot, Semaphore},
    task::JoinHandle,
};
use tower_http::cors::CorsLayer;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApiConfig {
    pub listen: SocketAddr,
    #[serde(default)]
    pub allowed_origins: Vec<String>,
}
impl ApiConfig {
    pub fn validate(&self) -> Result<(), String> {
        if !self.listen.ip().is_loopback() || self.allowed_origins.len() > 8 {
            return Err("API must bind a loopback address; at most 8 explicit origins".into());
        }
        for origin in &self.allowed_origins {
            let uri: axum::http::Uri = origin.parse().map_err(|_| "invalid API origin")?;
            if !matches!(uri.scheme_str(), Some("http" | "https"))
                || uri.authority().is_none()
                || uri.path() != "/"
                || uri.query().is_some()
                || origin.ends_with('/')
                || origin.len() > 256
                || HeaderValue::from_str(origin).is_err()
            {
                return Err(
                    "API origins must be exact http(s) origins without trailing slash".into(),
                );
            }
        }
        Ok(())
    }
}

/// Dropping the owner aborts the listener; shutdown allows a bounded graceful drain.
pub struct Server {
    pub address: SocketAddr,
    stop: Option<oneshot::Sender<()>>,
    task: JoinHandle<std::io::Result<()>>,
}
impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}
impl Server {
    pub async fn shutdown(mut self) -> Result<(), String> {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        match tokio::time::timeout(Duration::from_secs(6), &mut self.task).await {
            Ok(result) => result
                .map_err(|e| e.to_string())?
                .map_err(|e| e.to_string()),
            Err(_) => Err("HTTP shutdown timed out".into()),
        }
    }
}
#[derive(Clone)]
struct App {
    control_token: Option<String>,
    handle: Handle,
    chain_id: u64,
    difficulty: u8,
    genesis: Hash,
    origins: Vec<HeaderValue>,
    requests: Arc<Semaphore>,
    rate: Arc<Mutex<(Instant, u32)>>,
}
type ApiResult = Result<Json<Value>, ApiError>;
struct ApiError(StatusCode, String);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}
fn bad(message: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, message.into())
}
fn unavailable(message: String) -> ApiError {
    ApiError(StatusCode::SERVICE_UNAVAILABLE, message)
}
fn hash(value: &str) -> Result<Hash, ApiError> {
    let bytes = hex::decode(value).map_err(|_| bad("expected 64 hexadecimal characters"))?;
    bytes
        .try_into()
        .map_err(|_| bad("expected 64 hexadecimal characters"))
}

/// Start explicitly after `crate::start`. The CLI owns both lifetimes.
pub async fn start(
    handle: Handle,
    config: ApiConfig,
    genesis: &rubik_core::Genesis,
) -> Result<Server, String> {
    start_with_control(
        handle,
        config,
        genesis,
        std::env::var("RUBIK_MINING_CONTROL_TOKEN").ok(),
    )
    .await
}

/// Explicit server-only capability; absent by default. Never expose it to browsers.
pub async fn start_with_control(
    handle: Handle,
    config: ApiConfig,
    genesis: &rubik_core::Genesis,
    control_token: Option<String>,
) -> Result<Server, String> {
    config.validate()?;
    if control_token
        .as_ref()
        .is_some_and(|t| t.len() != 64 || !t.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("mining control token must contain 64 hexadecimal characters".into());
    }
    let app = App {
        control_token,
        handle,
        chain_id: genesis.chain_id,
        difficulty: genesis.difficulty_bits,
        genesis: genesis.ledger().map_err(|e| e.to_string())?.tip,
        origins: config
            .allowed_origins
            .iter()
            .map(|s| HeaderValue::from_str(s).expect("validated origin"))
            .collect(),
        requests: Arc::new(Semaphore::new(32)),
        rate: Arc::new(Mutex::new((Instant::now(), 0))),
    };
    let cors = CorsLayer::new()
        .allow_origin(app.origins.clone())
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([header::CONTENT_TYPE]);
    let router = Router::new()
        .route("/v1/status", get(status))
        .route("/v1/monetary", get(monetary))
        .route("/v1/mining", get(mining_status).post(mining_control))
        .route("/v1/mining/jobs", axum::routing::post(issue_work))
        .route("/v1/mining/jobs/{id}", get(check_work).delete(cancel_work))
        .route("/v1/mining/solutions", axum::routing::post(submit_work))
        .route("/v1/mempool", get(mempool))
        .route("/v1/blocks", get(blocks))
        .route("/v1/blocks/{id}", get(block))
        .route("/v1/accounts/{id}", get(account))
        .route("/v1/accounts/{id}/transactions", get(history))
        .route("/v1/transactions/{id}", get(transaction))
        .route("/v1/transactions", get(transactions).post(submit))
        .layer(DefaultBodyLimit::max(4096))
        .layer(cors)
        .layer(middleware::from_fn_with_state(app.clone(), limits))
        .with_state(app);
    let listener = TcpListener::bind(config.listen)
        .await
        .map_err(|e| e.to_string())?;
    let address = listener.local_addr().map_err(|e| e.to_string())?;
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(async move {
        axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = stopped.await;
            })
            .await
    });
    tracing::info!(event="api_started", %address);
    Ok(Server {
        address,
        stop: Some(stop),
        task,
    })
}
fn authorize_control(app: &App, headers: &HeaderMap) -> Result<(), ApiError> {
    let Some(token) = &app.control_token else {
        return Err(ApiError(
            StatusCode::FORBIDDEN,
            "mining control disabled".into(),
        ));
    };
    let expected = format!("Bearer {token}");
    let supplied = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if supplied.len() != expected.len()
        || supplied
            .bytes()
            .zip(expected.bytes())
            .fold(0u8, |diff, (a, b)| diff | (a ^ b))
            != 0
    {
        return Err(ApiError(
            StatusCode::UNAUTHORIZED,
            "unauthorized mining control".into(),
        ));
    }
    Ok(())
}
async fn mining_status(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    authorize_control(&app, &headers)?;
    app.handle
        .request(Command::MiningStatus)
        .await
        .map(Json)
        .map_err(unavailable)
}
async fn work_request(app: App, headers: HeaderMap, work: crate::mining_jobs::Work) -> ApiResult {
    authorize_control(&app, &headers)?;
    app.handle
        .request(|reply| Command::Work(work, reply))
        .await
        .map_err(unavailable)?
        .map(Json)
        .map_err(|error| match error {
            crate::mining_jobs::WorkError::Conflict(message) => {
                ApiError(StatusCode::CONFLICT, message.into())
            }
            crate::mining_jobs::WorkError::Invalid(message) => bad(message),
            crate::mining_jobs::WorkError::Capacity => ApiError(
                StatusCode::TOO_MANY_REQUESTS,
                "all job slots occupied".into(),
            ),
        })
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyWork {}
async fn issue_work(
    State(app): State<App>,
    headers: HeaderMap,
    Json(_): Json<EmptyWork>,
) -> ApiResult {
    work_request(app, headers, crate::mining_jobs::Work::Issue).await
}
async fn check_work(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult {
    work_request(app, headers, crate::mining_jobs::Work::Check(hash(&id)?)).await
}
async fn cancel_work(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult {
    work_request(app, headers, crate::mining_jobs::Work::Cancel(hash(&id)?)).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkSolution {
    job_id: String,
    nonce: String,
}
async fn submit_work(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<WorkSolution>,
) -> ApiResult {
    let nonce: u64 = input.nonce.parse().map_err(|_| bad("invalid nonce"))?;
    if nonce.to_string() != input.nonce {
        return Err(bad("expected canonical decimal nonce"));
    }
    work_request(
        app,
        headers,
        crate::mining_jobs::Work::Submit(hash(&input.job_id)?, nonce),
    )
    .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct MiningInput {
    pub enabled: Option<bool>,
    pub tick_ms: Option<u64>,
    pub hashes_per_tick: Option<u64>,
}
async fn mining_control(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<MiningInput>,
) -> ApiResult {
    authorize_control(&app, &headers)?;
    if (input.enabled.is_none() && input.tick_ms.is_none() && input.hashes_per_tick.is_none())
        || input.tick_ms.is_some_and(|ms| !(10..=60_000).contains(&ms))
        || input
            .hashes_per_tick
            .is_some_and(|n| !(1..=4096).contains(&n))
    {
        return Err(bad(
            "expected enabled, tick_ms (10..60000), or hashes_per_tick (1..4096)",
        ));
    }
    app.handle
        .request(|reply| Command::ConfigureMining(input, reply))
        .await
        .map(Json)
        .map_err(unavailable)
}
async fn limits(State(app): State<App>, request: Request, next: Next) -> Response {
    if let Some(origin) = request.headers().get(header::ORIGIN) {
        if !app.origins.contains(origin) {
            return ApiError(StatusCode::FORBIDDEN, "origin not allowed".into()).into_response();
        }
    }
    let Ok(_permit) = app.requests.try_acquire() else {
        return ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "too many concurrent requests".into(),
        )
        .into_response();
    };
    let allowed = {
        let mut rate = app.rate.lock().expect("rate lock poisoned");
        if rate.0.elapsed() >= Duration::from_secs(1) {
            *rate = (Instant::now(), 0);
        }
        rate.1 += 1;
        rate.1 <= 120
    };
    if !allowed {
        return ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "request rate exceeded".into(),
        )
        .into_response();
    }
    match tokio::time::timeout(Duration::from_secs(5), next.run(request)).await {
        Ok(mut response) => {
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(_) => ApiError(
            StatusCode::GATEWAY_TIMEOUT,
            "request timed out; submission outcome may be unknown".into(),
        )
        .into_response(),
    }
}
async fn status(State(app): State<App>) -> ApiResult {
    let s = app.handle.status().await.map_err(unavailable)?;
    Ok(Json(
        json!({"chain_id":app.chain_id.to_string(),"genesis":hex::encode(app.genesis),
        "difficulty_bits":app.difficulty,"height":s.height.to_string(),"tip":hex::encode(s.tip),
        "difficulty_policy":if s.last_timestamp.is_some(){"epoch_60_v1"}else{"fixed"},
        "initial_difficulty_bits":app.difficulty,"next_work":s.next_work.to_string(),
        "target_block_seconds":if s.last_timestamp.is_some(){Some(rubik_core::timing::BLOCK_SECONDS)}else{None},
        "next_target":hex::encode(s.next_target),"last_timestamp":s.last_timestamp.map(|t|t.to_string()),
        "chainwork":s.chainwork.to_string(),"state_root":hex::encode(s.state_root),
        "pending":s.pending,"pending_bytes":s.pending_bytes,"peers":s.peers,
        "listen_addresses":s.listen_addresses,"peer_id":s.peer_id,"rejected_messages":s.rejected_messages.to_string()}),
    ))
}
pub(crate) enum Read {
    Monetary,
    Mempool(usize),
    Account(Hash),
    BlockHeight(u64),
    BlockHash(Hash),
    Blocks(Option<u64>, usize),
    Transaction(Hash),
    History(Option<Hash>, Option<(Hash, u64, usize)>, usize),
}
async fn query(app: App, read: Read) -> ApiResult {
    let value = app
        .handle
        .request(|reply| Command::Query(read, reply))
        .await
        .map_err(|message| {
            if message == "history snapshot is no longer canonical" {
                ApiError(StatusCode::CONFLICT, message)
            } else {
                unavailable(message)
            }
        })?;
    if value.is_null() {
        Err(ApiError(
            StatusCode::NOT_FOUND,
            "not found on this node".into(),
        ))
    } else {
        Ok(Json(value))
    }
}
async fn account(State(app): State<App>, Path(id): Path<String>) -> ApiResult {
    query(app, Read::Account(hash(&id)?)).await
}
async fn monetary(State(app): State<App>) -> ApiResult {
    query(app, Read::Monetary).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PoolPage {
    limit: Option<usize>,
}
async fn mempool(State(app): State<App>, Query(page): Query<PoolPage>) -> ApiResult {
    let limit = page.limit.unwrap_or(20);
    if !(1..=20).contains(&limit) {
        return Err(bad("limit must be 1..20"));
    }
    query(app, Read::Mempool(limit)).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HistoryPage {
    cursor: Option<String>,
    limit: Option<usize>,
}
async fn history(
    State(app): State<App>,
    Path(id): Path<String>,
    Query(page): Query<HistoryPage>,
) -> ApiResult {
    history_query(app, Some(hash(&id)?), page).await
}
async fn transactions(State(app): State<App>, Query(page): Query<HistoryPage>) -> ApiResult {
    history_query(app, None, page).await
}
async fn history_query(app: App, address: Option<Hash>, page: HistoryPage) -> ApiResult {
    let limit = page.limit.unwrap_or(10);
    if !(1..=20).contains(&limit) {
        return Err(bad("limit must be 1..20"));
    }
    let cursor = page
        .cursor
        .map(|cursor| {
            let parts: Vec<_> = cursor.split(':').collect();
            if parts.len() != 3 {
                return Err(bad("invalid history cursor"));
            }
            let height = decimal(parts[1])?;
            let index = decimal(parts[2])?;
            if height == 0 || index >= 1024 {
                return Err(bad("invalid history position"));
            }
            Ok((hash(parts[0])?, height, index as usize))
        })
        .transpose()?;
    query(app, Read::History(address, cursor, limit)).await
}
async fn block(State(app): State<App>, Path(id): Path<String>) -> ApiResult {
    let read = if id.len() == 64 {
        Read::BlockHash(hash(&id)?)
    } else {
        Read::BlockHeight(id.parse().map_err(|_| bad("invalid block height"))?)
    };
    query(app, read).await
}
async fn transaction(State(app): State<App>, Path(id): Path<String>) -> ApiResult {
    query(app, Read::Transaction(hash(&id)?)).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    before: Option<u64>,
    limit: Option<usize>,
}
async fn blocks(State(app): State<App>, Query(page): Query<Page>) -> ApiResult {
    let limit = page.limit.unwrap_or(10);
    if !(1..=20).contains(&limit) {
        return Err(bad("limit must be 1..20"));
    }
    query(app, Read::Blocks(page.before, limit)).await
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SignedTransaction {
    pub chain_id: String,
    pub sender: String,
    pub recipient: String,
    pub amount: String,
    pub fee: String,
    pub nonce: String,
    pub signature: String,
}
impl From<&Transaction> for SignedTransaction {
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
fn decimal(text: &str) -> Result<u64, ApiError> {
    if text.is_empty()
        || !text.bytes().all(|c| c.is_ascii_digit())
        || (text.len() > 1 && text.starts_with('0'))
    {
        return Err(bad("expected canonical unsigned decimal string"));
    }
    text.parse().map_err(|_| bad("integer exceeds u64"))
}
async fn submit(
    State(app): State<App>,
    Json(tx): Json<SignedTransaction>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let signature = hex::decode(tx.signature).map_err(|_| bad("invalid signature hex"))?;
    if signature.len() != 64 {
        return Err(bad("signature must be 64 bytes"));
    }
    let tx = Transaction {
        chain_id: decimal(&tx.chain_id)?,
        sender: hash(&tx.sender)?,
        recipient: hash(&tx.recipient)?,
        amount: decimal(&tx.amount)?,
        fee: decimal(&tx.fee)?,
        nonce: decimal(&tx.nonce)?,
        signature,
    };
    let bytes = serde_json::to_vec(&tx).map_err(|e| bad(e.to_string()))?;
    let id = app.handle.submit(bytes).await.map_err(|e| {
        if e == "node queue full or closed" || e == "node stopped" {
            unavailable(e)
        } else {
            ApiError(StatusCode::UNPROCESSABLE_ENTITY, e)
        }
    })?;
    Ok((
        StatusCode::ACCEPTED,
        Json(json!({"id":hex::encode(id),"status":"pending"})),
    ))
}
fn tx_value(tx: &Transaction) -> Value {
    let mut value =
        serde_json::to_value(SignedTransaction::from(tx)).expect("transaction serialization");
    value["id"] = json!(hex::encode(tx.id()));
    value
}
fn block_value(block: &Block, details: bool) -> Value {
    let h = &block.header;
    let mut value = json!({"id":hex::encode(block.id()),"height":h.height.to_string(),"chain_id":h.chain_id.to_string(),
        "parent":hex::encode(h.parent),"miner":hex::encode(h.miner),"nonce":h.nonce.to_string(),"target":hex::encode(h.target),
        "transaction_count":h.transaction_count.to_string(),"transaction_root":hex::encode(h.transaction_root),"state_root":hex::encode(h.state_root)});
    if details {
        value["transactions"] = json!(block.transactions.iter().map(tx_value).collect::<Vec<_>>());
    }
    if let Some(timestamp) = h.timestamp {
        value["timestamp"] = json!(timestamp.to_string());
    }
    value
}
pub(crate) fn read(node: &Node, read: Read) -> Result<Value, String> {
    let ledger = node.store.ledger();
    let mut result = match read {
        Read::Monetary => {
            use rubik_core::monetary::*;
            match &ledger.rewards {
                Some(rewards) => {
                    json!({"policy":"rubik_coin_v1", "asset":"RubikCoin", "decimals":8,
                    "max_supply":MAX_SUPPLY.to_string(), "minted":rewards.minted.to_string(),
                    "next_subsidy":subsidy(ledger.height.saturating_add(1)).to_string(),
                    "halving_interval":HALVING_INTERVAL.to_string(), "maturity":MATURITY.to_string(),
                    "locked":rewards.pending.values().map(|(_, amount)| *amount).sum::<u64>().to_string()})
                }
                None => {
                    json!({"policy":"legacy_fees_only", "asset":null, "decimals":null, "next_subsidy":"0"})
                }
            }
        }
        Read::Mempool(limit) => {
            let items: Vec<_> = node.pool.page(0, limit).iter().map(tx_value).collect();
            json!({"items":items, "total":node.pool.len(), "bytes":node.pool.bytes().to_string(), "truncated":node.pool.len() > limit})
        }
        Read::History(address, cursor, limit) => {
            let (anchor, before) = cursor.map_or(
                (ledger.tip, (ledger.height, usize::MAX)),
                |(anchor, height, index)| (anchor, (height, index)),
            );
            let anchor_height = if cursor.is_none() {
                ledger.height
            } else {
                node.store
                    .block_by_hash(&anchor)
                    .map(|b| b.header.height)
                    .ok_or("history snapshot is no longer canonical")?
            };
            if anchor_height > 0
                && node
                    .store
                    .block(anchor_height)
                    .map_err(|e| e.to_string())?
                    .is_none_or(|b| b.id() != anchor)
            {
                return Err("history snapshot is no longer canonical".into());
            }
            let before = before.min((anchor_height, usize::MAX));
            let rows = match address {
                Some(address) => node.store.address_transfers(&address, before, limit + 1),
                None => node.store.confirmed_transfers(before, limit + 1),
            };
            let items: Vec<_> = rows.iter().take(limit).map(|(block, index)| json!({
                "transaction":tx_value(&block.transactions[*index]), "status":"confirmed", "block":hex::encode(block.id()),
                "height":block.header.height.to_string(), "index":index.to_string(),
                "confirmations":(ledger.height-block.header.height+1).to_string()
            })).collect();
            let next = if rows.len() > limit {
                let (block, index) = rows[limit - 1];
                Some(format!(
                    "{}:{}:{}",
                    hex::encode(anchor),
                    block.header.height,
                    index
                ))
            } else {
                None
            };
            json!({"address":address.map(hex::encode), "snapshot":hex::encode(anchor), "snapshot_height":anchor_height.to_string(), "items":items, "next_cursor":next})
        }
        Read::Account(address) => {
            let account = ledger.state.0.get(&address);
            let locked = ledger
                .rewards
                .as_ref()
                .map_or(0, |r| r.locked_balance(&address));
            json!({"address":hex::encode(address),"exists":account.is_some() || locked > 0,
                "locked_rewards":locked.to_string(),
                "balance":account.map_or(0, |a|a.balance).to_string(),"nonce":account.map_or(0, |a|a.nonce).to_string()})
        }
        Read::Blocks(before, limit) => {
            let top = before.map_or(ledger.height, |b| b.saturating_sub(1).min(ledger.height));
            let mut items = Vec::new();
            for height in (1..=top).rev().take(limit) {
                if let Some(block) = node.store.block(height).map_err(|e| e.to_string())? {
                    items.push(block_value(&block, false));
                }
            }
            let next = if top > items.len() as u64 {
                Some((top - items.len() as u64 + 1).to_string())
            } else {
                None
            };
            json!({"items":items,"next_before":next})
        }
        Read::BlockHeight(_) | Read::BlockHash(_) => {
            let block = match read {
                Read::BlockHeight(height) => node.store.block(height).map_err(|e| e.to_string())?,
                Read::BlockHash(id) => node.store.block_by_hash(&id).cloned(),
                _ => unreachable!(),
            };
            let Some(block) = block else {
                return Ok(Value::Null);
            };
            let canonical = node
                .store
                .block(block.header.height)
                .map_err(|e| e.to_string())?
                .is_some_and(|b| b.id() == block.id());
            let mut value = block_value(&block, true);
            value["canonical"] = json!(canonical);
            value
        }
        Read::Transaction(id) => {
            if let Some(block) = node.store.transaction_block(&id) {
                let tx = block
                    .transactions
                    .iter()
                    .find(|tx| tx.id() == id)
                    .ok_or("transaction index mismatch")?;
                json!({"transaction":tx_value(tx),"status":"confirmed","block":hex::encode(block.id()),
                    "height":block.header.height.to_string(),"confirmations":(ledger.height-block.header.height+1).to_string()})
            } else if let Some(tx) = node.pool.page(0, 4096).iter().find(|tx| tx.id() == id) {
                json!({"transaction":tx_value(tx),"status":"pending"})
            } else {
                return Ok(Value::Null);
            }
        }
    };
    result["tip"] = json!(hex::encode(ledger.tip));
    result["tip_height"] = json!(ledger.height.to_string());
    Ok(result)
}
