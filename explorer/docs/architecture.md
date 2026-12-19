# Explorer architecture

This page describes the read-only RubikScan routes. The same website also hosts
separate [wallet](wallet.md) and [mining](../../MINING_DASHBOARD_API.md) flows.
See the [whole-system architecture](../../docs/architecture.md) for their boundaries.

```text
Server route/layout → client query boundary → same-origin GET /api/explorer
                                              ↓ validate identifier
                                     explicit demo | default live
                                     fixtures     | request adapter
                                                  ↓
                                       configured Rust node /v1/*
```

App Router layouts, route parameter resolution and consensus documentation render
on the server. Interactive explorer reads use a scoped TanStack Query provider.
The landing page is preserved. Only the chart module is dynamically loaded.
TanStack Table renders semantic tables. Tailwind supplies the existing baseline;
scoped CSS extends the shared typography, palette and editorial rules.

Query keys include resource, identifier and pagination cursor. Queries share cached
block details, cancel unused requests, refresh on focus, and use an 8-second stale
window and 60-second retention. Status, head blocks and details poll every 12
seconds while visible; the user may pause or manually refresh. Earlier block pages
are stable until refresh. Polling resumes after a disconnected node returns.
Expected API failures are result envelopes, so interval/focus/manual reads retry
them; transport errors get one immediate query retry.

Blocks use the node's `before` cursor, 10 at a time. Recent transfers are a deduped
sample from at most four nonempty blocks on the current block page. Details are
included only when canonical and observed at the page's tip. Transfers within a
block/sample paginate locally, 10 rows at a time. A block response is bounded to
1,024 transfers by the existing API parser; no whole-chain download occurs.

Integers remain decimal strings. BigInt is used for formatting and adjacent heights;
no amount passes through Number. Only the bounded transfer count is converted for
chart geometry. No token decimals or ticker is invented.

The same-origin route accepts only known read resources with validated identifiers.
The upstream origin is configured server-side, rejects credentials/redirects and
has a four-second timeout, a 2 MiB body cap and caller cancellation. It validates
all consumed fields through Zod string/object parsers and protocol bounds and
cross-field checks. This explorer adapter has no write proxy, private-key input
or caller-selected destination URL. Wallet preparation/submission and local
mining controls use separate routes and access checks.

Snapshots are independent observations, not an atomic multi-resource view. A changed
tip can indicate either new blocks or a reorganization; the UI never claims which.
Confirmations are canonical inclusion counts, not economic finality.
