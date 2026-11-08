# RubickWallet: live data and local signing

`/wallet` reads a public address from a RubikCoin node through `GET /api/wallet`.
The browser never receives a node origin, operator token or private key. The proxy
uses only the trusted server-side `RUBIK_NODE_URL`. Reading is always available;
preparation and signed-transaction submission are enabled explicitly as below.
Private keys are never imported or generated in the browser.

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

## Prepare, sign locally, submit

Set `$env:RUBIK_WALLET_ORIGIN = 'http://localhost:3000'` in the Next.js server's
PowerShell window and restart it. This must exactly match the browser origin
(including hostname and port). Without it, transfer actions are disabled.
Use the loopback-bound startup command above. Origin/Host checks prevent browser
cross-site requests; they are not authentication for a public deployment.

1. Watch the public address of your own CLI wallet and choose **Подготовить перевод**.
   Enter the recipient, coin amount and positive fee (minimum 0.00000001).
2. Review every field and download `request.json`. The server reads fresh balance,
   chain/genesis and nonce. Pending outgoing transfers or a truncated mempool block
   preparation conservatively; no complete reservation index is implied.
3. From the repository root, run:

   ```powershell
   cargo run --locked -p rubik-wallet -- sign-request "wallet.rubik-wallet" "request.json" "signed.json"
   ```

   Substitute actual paths. Check the CLI's printed recipient, atomic-unit amount,
   fee and network before entering your password. The command checks that the
   request sender matches the encrypted wallet and never overwrites an output file.
4. Upload only `signed.json`. Key-file objects are rejected in the browser before
   transmission. The server checks exact request fields, Ed25519 signature and ID.
   Upload/inspection does not broadcast the transfer.
5. Choose **Подтвердить и отправить**. The server rechecks network, balance, nonce
   and pending transfers. It checks the transaction ID for prior acceptance before
   attempting a single POST to the node. A matching 202 receipt means **pending**,
   not confirmed. Use the transaction link to inspect confirmations.

A timeout, malformed receipt or uncertain upstream response produces **unknown
outcome**, not automatic retry. Keep the signed file and check its ID before
resubmission. A preflight failure reports the error without broadcasting. Reads and
submission are not atomic; the node remains authoritative for nonce and balance.
The UI pauses refresh/address changes during preparation, and never increments
balances optimistically. Demo mode still cannot submit.

The unsigned request contains format, genesis, chain_id, sender, recipient, amount,
fee and nonce. Money/nonce use u64 decimal strings. **Genesis is context only**:
protocol v1 signatures bind chain ID but not genesis. The website checks genesis
before sending; the CLI cannot cryptographically bind it without a protocol change.
Do not reuse chain IDs for incompatible networks or sign based on unverified site
claims. Inspect the intended recipient and amounts in the independent CLI display.

For a new owned test address use `rubik-wallet create` (see the
[CLI guide](../../docs/wallet.md)), configure a test miner to that public address,
and wait for reward maturity. The example miner above uses a public fixture, not
a private wallet to hold valuable assets.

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
Next.js server on 3101. It mines rewards past maturity, prepares and submits via the browser a transfer signed
with the public fixture seed in the test process, checks pending/confirmed views,
unknown accounts, error recovery, desktop/mobile overflow and axe results. It stops
its own processes afterwards. No user keys or existing chain databases are used.
Generated screenshots and traces stay under ignored `test-results/`.
