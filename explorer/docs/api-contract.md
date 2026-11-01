# API integration contract

Authority: [`crates/node/src/api.rs`](../../crates/node/src/api.rs) and
[core HTTP documentation](../../docs/api.md), inspected during implementation.
The address-history integration adds a canonical address index to the Rust core
without changing consensus rules or signed encodings.

## Implemented reads

| Node route | Consumed fields / semantics |
| --- | --- |
| `GET /v1/status` | chain ID, genesis, height, tip, cumulative chainwork, state root, difficulty bits, pending count, peer count |
| `GET /v1/mempool?limit=20` | signed pending transfer sample, total count, node-encoded bytes, explicit truncation, tip and height from one actor read |
| `GET /v1/blocks?limit=10&before=H` | descending canonical summaries, exclusive height cursor, tip, tip height; at most 20 summaries supported by node |
| `GET /v1/blocks/{heightOrHash}` | summary plus canonical boolean and full transfers; parent, miner, target, nonce, transaction root and state root |
| `GET /v1/transactions/{hash}` | signed transfer with `pending`, or `confirmed` plus canonical block, height and confirmations; unknown is HTTP 404 |
| `GET /v1/transactions?limit=10&cursor=C` | global canonical feed, `address:null`, same snapshot/cursor semantics as address history |
| `GET /v1/accounts/{address}` | exists, confirmed balance, next nonce, snapshot tip and height; an unused address is a valid zero-state result |
| `GET /v1/accounts/{address}/transactions?limit=10&cursor=C` | canonical signed transfers, height/index ordering, snapshot cutoff, current confirmations, next cursor; HTTP 409 after anchor reorg |

All identifiers are 64 hexadecimal characters. Heights and u64 amounts/fees/nonces
are canonical decimal strings. Chainwork is u128. Signatures contain 64 bytes
encoded as 128 hex characters. No token scale is defined, so values remain base units.

Block summaries contain `id`, `height`, `chain_id`, `parent`, `miner`, `nonce`,
`target`, `transaction_count`, `transaction_root`, `state_root`. Transfers contain
`id`, `chain_id`, `sender`, `recipient`, `amount`, `fee`, `nonce`, `signature`.

The browser requests `/api/explorer?resource=status|blocks|block|tx|address|history|transactions|mempool` with
validated `id`/`before` parameters. Responses use `{ok:true,data,mode}` or
`{ok:false,kind,message,mode}`. Expected node failures remain result envelopes
(`offline`, `invalid`, `missing`, `busy`, `reorg`); invalid browser requests return HTTP 400.
History uses `before` to carry the node's cursor. The UI offers Latest history to
discard an invalidated snapshot and restart. Each page contains at most 10 items;
incoming/outgoing self-transfers appear once. Pending entries, genesis allocations
and miner fee credits are excluded. Balances remain separate observations.
The destination is a trusted server environment variable, never browser input.
Read envelopes and node fetches are `no-store`. The adapter applies Zod runtime
parsing, protocol ranges, ordering, cursor and confirmation consistency checks,
four-second cancellation and 2 MiB response limits. Amounts are never JSON numbers.

Live mode is the default. `RUBIK_EXPLORER_MODE=demo` explicitly selects the separate
`src/lib/demo.ts` adapter and adds `mode:demo` to every result. No live error causes
fixture substitution. Demo samples do not claim valid cryptographic signatures.

## Missing capabilities

No timestamp exists in the consumed protocol headers. Do not estimate UTC dates,
block intervals or TPS from height. No size/version metadata,
validator registry, staking or stream exists. The node's signed
transaction submission route is intentionally not proxied by this read-only app.
404 does not imply rejection or that a transaction never existed: mempool entries
are volatile and reorganizations can alter canonical membership.

## Proposed contracts (not implemented or called)

These require review by the Rust core owner; they are not guarantees or available
endpoints. Follow the current decimal-string and error conventions.

```ts
type Snapshot = { tip: string; tip_height: string };
type IndexedTransfer = {
  transaction: { id: string; chain_id: string; sender: string; recipient: string;
    amount: string; fee: string; nonce: string; signature: string };
  status: "confirmed"; block: string; height: string; confirmations: string;
};
type TransferPage = Snapshot & {
  items: IndexedTransfer[]; next_cursor: string | null;
};
// GET /v2/metadata
type Metadata = { protocol_version: string; consensus: "pow";
  amount_unit: "base"; token_decimals: number | null;
  capabilities: string[] };
```

Bind cursors to a canonical tip and reject stale snapshots explicitly (for example
HTTP 409), rather than silently mixing pages. Define per-address direction and
deduplication for self-transfers. Any event API must define sequence IDs,
reconnections, removed blocks and pending eviction before UI streaming is added.
Time series require a protocol timestamp policy and a documented aggregation scope.
