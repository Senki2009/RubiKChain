# Implemented explorer integration

Authority: [core HTTP contract](../../docs/api.md). `src/lib/node-api.ts` is used by
the `/explorer` server component. `RUBIK_NODE_URL` chooses one trusted origin,
default http://127.0.0.1:42001. Browser input cannot select a destination.

Reads use validated hashes/heights, no-store, a 4-second abort timeout, a 2 MiB
response cap, no redirects and runtime validation of all consumed fields.
u64/u128 remain decimal strings. Array sizes, pagination order and confirmation
counts are checked. Amounts and fees are displayed in base units.

The result is real data or an explicit offline/invalid/missing/busy state. No mocks.
A 404 does not prove a transaction never existed: side-branch transactions and
volatile mempool entries can disappear. Each result shows its observation height/tip.
Pagination warns on changed tips; changes are not automatically labeled reorgs.
Independent reads are not pinned snapshots and confirmations are not finality.

No wallet, POST proxy or public API is exposed. All reads are server-to-node,
so no browser CORS permissions are added. Use the node CLI/API for signed submission.
