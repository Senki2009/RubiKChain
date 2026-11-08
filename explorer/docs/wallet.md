# RubickWallet: live read-only integration

`/wallet` reads a public address from a RubikCoin node through `GET /api/wallet`.
The browser never receives a node origin, operator token or private key. The proxy
uses only the trusted server-side `RUBIK_NODE_URL` and fixed read-only `/v1/` paths.
There are no signing or transaction-submission methods in this integration.

## Run against RubikCoin

Use a new RubikCoin genesis, not the legacy three-node `npm run local` fixture.
From the repository root, once for an unused directory:

```powershell
cargo run --locked -p rubik-node -- init-node examples/rubikcoin-testnet.json target/rubikcoin-wallet
cargo run --locked -p rubik-node -- run target/rubikcoin-wallet/node.json
```

On later runs, use only the second command. The example mines to a **public fixture
address**; it is for testing only. Existing databases are not converted. Keep the
node running and, in a second PowerShell window, start the website:

```powershell
cd explorer
$env:RUBIK_NODE_URL = 'http://127.0.0.1:42021'
$env:RUBIK_WALLET_MODE = 'live'
$env:RUBIK_EXPLORER_MODE = 'live'
npm run dev -- --hostname 127.0.0.1
```

Open `/wallet` and enter the public fixture address:
`8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c`.
Choose unused ports or stop your existing instance if 42021/41021 are occupied.
The optional timed genesis documented in [timing.md](../../docs/timing.md) also
works; the wallet does not assume fixed difficulty or manufacture timestamps.

## Data semantics

- Live is the default. `RUBIK_WALLET_MODE=demo` enables the isolated browser fixture
  adapter and visible demo controls; restart Next.js after changing mode. Live
  failures never fall back to synthetic balances.
- The monetary endpoint must report `rubik_coin_v1`, `RubikCoin`, 8 decimals and
  maturity 100. Legacy networks show an explicit incompatibility error.
- Confirmed balance excludes locked rewards, but **does not subtract pending
  outgoing transfers**. It is not a calculated amount available for a new transfer.
- Amounts remain decimal strings on the wire and `BigInt` in the UI. No float
  conversion or rounding is used for money.
- Five bounded reads fetch status, monetary metadata, account, a 20-item confirmed
  history page and the first 20 node-wide mempool items. Tip/height must agree across
  the responses; a mismatch retries once, then reports an error. This is a consistency
  check, not an atomic server snapshot or independent cryptographic verification.
- Pending items are filtered by address from that bounded node-wide sample. The UI
  explicitly warns when truncated. No claim of a complete pending-address history
  or reservation total is made. Mempool changes are not atomic with account reads.
- History uses the node's anchor cursor. Reorganized anchors produce an error with
  a return-to-latest action. Paging replaces the current page; it does not silently
  merge unrelated snapshots. Self transfers are labeled separately without a false
  net debit; fees are paid by the sender.
- Block height and observed confirmations replace unavailable transaction dates.
  Mining rewards are implicit state changes, not signed transfers in history.
- Visible live first pages refresh every 12 seconds, with manual refresh and pause.
  Older pages and failed reads pause automatic refresh. Changing addresses cancels
  the previous request; failed reads clear displayed balances instead of showing zero.
- Genesis, chain ID, tip and nonce identify the observed network/state. An unknown
  address is explicitly identified. The address/QR is public information only and
  does not demonstrate ownership. Check the intended network before receiving funds.

The existing demo-only transfer review remains available in demo mode. Live
preparation, CLI signing and submission are a separate next milestone.

## Verification

```powershell
npm test
npm run typecheck
npm run build
npx playwright test tests/e2e/wallet.spec.ts
# Requires target/debug/rubik-node.exe built from the Rust workspace on Windows:
npx playwright test --config playwright.wallet-live.config.ts
```

The live test starts an isolated temporary RubikCoin node on 42141 and a production
Next.js server on 3101. It mines rewards past maturity, submits a transfer signed
with the public fixture seed in the test process, checks pending/confirmed views,
unknown accounts, error recovery, desktop/mobile overflow and axe results. It stops
its own processes afterwards. No user keys or existing chain databases are used.
Generated screenshots and traces stay under ignored `test-results/`.
