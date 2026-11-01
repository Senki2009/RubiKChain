# RubiKChain website and explorer

Next.js, TypeScript and Tailwind. The landing-page cube is an explanatory SVG model.
The separate `/explorer` route reads a real local RubiKChain node.

## Start locally

From the repository root, create a new testnet directory:

```powershell
cargo run --locked -p rubik-node -- init-testnet testnet
```

Run the observer and miner in separate terminals:

```powershell
cargo run --locked -p rubik-node -- run testnet/node1.json testnet/transfer.json
cargo run --locked -p rubik-node -- run testnet/node2.json
```

Omit the transfer argument on restart. In another terminal:

```powershell
cd explorer
npm ci
npm run dev
```

Open http://localhost:3000/explorer. Node.js 22.18+ is required for adapter tests.
The default node is http://127.0.0.1:42001. To select another node, copy
`.env.example` to `.env.local`, set `RUBIK_NODE_URL`, then restart Next.js.
This is a server-only setting; browser input cannot select the destination.
Next.js must run on the same host as the loopback API. Public deployment is not included.

## Behavior

Canonical block history, block/transaction/account lookup, confirmed balances and
pending/confirmed transfers are real node reads. All chain integers remain exact
strings; amounts are base units. Normal GET forms and links work without JavaScript.
Reads happen on navigation. Refresh latest returns to the head. Earlier pages carry
a tip marker and warn when it changes. Separate requests are not a pinned snapshot.

Offline, missing, invalid and empty responses are explicit. There is no synthetic
data, fabricated hashrate, global miner count or finality claim. The website is
read-only; no wallet or private keys are needed. Server-side reads need no CORS change.

## Validation

Run `npm test`, `npm run typecheck`, `npm run build`; preview with `npm start`.
Adapter tests cover large integers, response validation, cursors, confirmation counts,
HTTP failures, timeouts and response size limits. Browser checks used a real Rust
node: block 1 -> signed transfer -> recipient balance 100, desktop/mobile layout
and offline state after stopping the node. Rust reorganization tests remain in the workspace.

Fonts download during build through next/font, then are self-hosted. Building needs
access to Google Fonts. Public hosting and adversarial HTTP load remain untested.

[HTTP contract](../docs/api.md) · [Adapter details](docs/api-contract.md)
