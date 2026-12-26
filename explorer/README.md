# RubikScan

## Public website mode

The default `RUBIK_SITE_MODE=public` permits reads only. Use `npm run start:public`
after building to force that mode and bind loopback for an HTTPS reverse proxy.
Mining controls, worker observations and transfer preparation/submission return
403 even if stale operator settings are present. Only `RUBIK_SITE_MODE=local`
enables operator routes; the `local`, `local:coin` and demo-recording launchers set
it explicitly. Never expose a local-mode process to the Internet.

Run `npm run test:public` against the production build. See the
[deployment guide](../docs/web-launch.md) and [publication review](../docs/publication-review.md).

## Mining monitoring panel

Open `/mining` for monitoring and optional local mining controls. Monitoring uses
`RUBIK_NODE_URL`; controls target `RUBIK_MINING_NODE_URL` and require a server
capability. See **Local mining controls** below. Set
`RUBIK_MINING_MODE=demo` to develop without a node; the permanent **Demo Mode**
notice identifies synthetic fixtures. Set `RUBIK_EXPLORER_MODE=demo` as well to
inspect the same fixtures through RubikScan links. Neither mode falls back to demo
on connection failure. Restart Next.js after changing environment variables.

Optionally set `RUBIK_MINER_ADDRESS` to a public address, or enter one in the panel.
This is an observation filter, not proof of address ownership. Block pages contain
at most ten records; matches are restricted to the loaded page. All-time miner
counts and node version are unavailable. Timed networks expose block timestamps.
Polling runs every 12 seconds while the tab is active, with pause and manual
refresh. Historical pages do not auto-refresh. Failed reads retain the previous
successful data with an explicit stale notice. The observation log lasts for the
current page session. Light/dark theme is saved locally; addresses are not saved.

See [MINING_DASHBOARD_API.md](../MINING_DASHBOARD_API.md) for the implemented
contract, limitations and future backend requirements. Mining browser tests run
with `npx playwright test --config playwright.mining.config.ts`.

A RubikChain website with a read-only block explorer, local mining controls,
a wallet preparation/submission flow and a landing page.
Next.js App Router, strict TypeScript, Tailwind CSS, TanStack Query/Table, Recharts,
Lucide and Zod. The Rust node implements SHA-256 Proof-of-Work: fixed difficulty
by default, with an opt-in timed genesis and bounded retarget. Website controls
do not change consensus rules. See the [project demonstration guide](../docs/demo.md).

## Local development

### Phone access on a trusted home LAN (read-only)

Keep `npm run local:coin` running on the PC. In a second terminal in this directory:

```powershell
npm run phone -- 192.168.1.39
```

Replace the example with the PC's actual private IPv4 address. The gateway binds
only that interface on port 3001 and forwards an explicit allowlist of GET/HEAD
reads to the loopback website. Open `http://<PC-IP>:3001/explorer` or `/wallet`
on the phone using the same home Wi-Fi. Root redirects to the explorer.
The node API and operator website remain on loopback. Mining routes, transfer
routes, other methods and WebSocket upgrades are blocked. Cookies, credentials
and middleware override headers are not forwarded. Wallet transfer controls may
still be visible, but their requests are rejected by the gateway.

This is unauthenticated HTTP viewing for a trusted LAN: other devices on the
allowed subnet can also read the chain. Do not forward this port on the router.
Clipboard features requiring a secure browser context may be unavailable over
LAN HTTP. Private keys and signing remain on the PC.

On Windows allow inbound TCP 3001 only for the selected local IP/interface and
home subnet. For example, from an elevated PowerShell (adjust addresses/interface):

```powershell
New-NetFirewallRule -Name RubiKChain-Phone-ReadOnly-3001 -DisplayName 'RubiKChain phone read-only LAN' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3001 -LocalAddress 192.168.1.39 -RemoteAddress 192.168.1.0/24 -InterfaceAlias Ethernet -Profile Any
```

Ctrl+C in the gateway terminal stops phone access; the local website can keep
running. Disable the firewall exception with
`Disable-NetFirewallRule -Name RubiKChain-Phone-ReadOnly-3001`.
If DHCP changes the PC address, restart the gateway and update the rule. If the
phone cannot connect, check guest-network/client isolation and VPN routing.
`node --test tests/phone-view.test.mjs` checks allowlisting and header filtering.

### Run the RubikCoin stack

From this directory, run `npm ci` then `npm run local:coin`. The launcher builds
the Rust node, CLI wallet and production website. `/explorer`, `/mining` and
`/wallet` all connect to one RubikCoin node at `127.0.0.1:42021`. Open the website
using **http://localhost:3000** so the mining and wallet origin checks match.
All three modes are forced to live; no `.env.local` edit is needed.

Mining starts paused; start it explicitly on `/mining`. The printed watch address
comes from the persisted node configuration. By default it is the public fixture
miner from `examples/rubikcoin-testnet.json`, not a secret wallet. On Windows,
stop the stack and run `../scripts/setup-local-wallet.ps1` to create and connect
your own local test wallet; see [key storage and backup](../docs/wallet.md).
Paste the printed address into `/wallet` to see rewards, initially locked for 100 blocks.
The local preset uses fixed difficulty. It does not create a private key or sign
transfers; signing still happens with the CLI wallet and submission requires the
existing explicit review flow.

Ports `3000`, `41021` and `42021` must be free. Data and logs are kept in
`target/rubikcoin-local/`; Ctrl+C stops only this launcher's children. Restarting
preserves the chain and starts mining paused again. The temporary mining control
token is regenerated on each launch and stays server-side. Do not run this
fixture preset as a public network. The legacy launcher below remains separate.

`npm run test:coin` builds and verifies the stack in a fresh
`target/rubikcoin-check-*` directory, checks protected start/stop, observes a locked
reward in the wallet, rejects spending it before maturity, mines past maturity,
and signs/submits a public-fixture transfer. It verifies exact balances and fees,
duplicate submission, confirmation and history, then restarts the node to verify
persistence and stops its
processes. Test data and logs remain for inspection. Add `-- --skip-build` to either
command only when the Rust binaries and production website are already current.

### Run the legacy three-node network

With Rust and Node.js installed, run from `explorer/`:

```powershell
npm ci
npm run local
```

The same launcher also serves `/mining`, forces `RUBIK_MINING_MODE=live`, and
defaults its public observation address to node 2's miner. An explicit
`RUBIK_MINER_ADDRESS` from the launcher environment takes precedence. This is a
public address filter, not ownership verification or a mining control. The live
check compares the panel's genesis and a block against the node and verifies
pagination and invalid input. Monitoring routes reject POST; the separate control
route tests authorized start/stop, workload settings and cross-origin rejection.

This builds the Rust node and production website, starts three local PoW nodes
and RubikScan at http://localhost:3000/explorer, and verifies real blocks,
a confirmed transaction and its recipient balance through the website API.
The launcher forces `live` mode even if the shell or `.env.local` selects demo.
It submits one signed public test fixture (100 test units); it never uses a wallet
or private credentials. The explorer itself remains read-only.

Ports 3000, 41001–41003 and 42001–42003 must be free. Databases and logs live in
`../target/rubikscan-local/` and survive restart. Ctrl+C stops the launched
processes. `npm run local -- --skip-build` reuses existing builds; use this only
when source has not changed. `npm run test:live` runs the same integration check
in a fresh `target/rubikscan-check-*/network` directory, without using the persistent
local chain. It stops all processes on completion and returns a nonzero exit code
on failure. An incomplete persistent directory is reported for inspection rather
than silently overwritten.
Startup checks exercise the controls while miners run, then temporarily pause
the owned nodes and synchronize their heads for cross-resource assertions. One
miner confirms the fixture if it was orphaned. The launcher checks the paused
snapshot and restores each node's previous enabled state before leaving the
normal local stack running; `test:live` verifies restoration and then stops it.
These commands are for a local development testnet with public keys and test
coins, not a public network deployment.

### Connect the website to an existing node

Requires Node.js 22.18+ and npm. From `explorer/`:

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Open [RubikScan](http://localhost:3000/explorer). The server reads the trusted origin
in `RUBIK_NODE_URL` (default `http://127.0.0.1:42001`). Start a node using the
[core instructions](../README.md) and [HTTP contract](../docs/api.md). The node
binds loopback, so Next.js must have access to that host. No browser CORS change or
private credentials are needed. Fonts download at build time through `next/font`
and are then self-hosted.

For frontend development without a node, set `RUBIK_EXPLORER_MODE=demo` in
`.env.local` and restart Next.js. Every data screen shows a prominent synthetic
data notice. Fixtures are deterministic, not signed or mined protocol artifacts.
Live mode never silently falls back to demo. Change the mode back to `live` to
connect to the node.

## Functionality

- `/explorer`: head observation, server-paginated canonical blocks, bounded recent
  transfer sample and lazily loaded transfers-per-block chart.
- `/explorer/block/[heightOrHash]`: commitments, miner, nonce, target, exact
  transaction list, full-value copying and adjacent canonical heights.
- `/explorer/tx/[hash]`: pending/confirmed semantics, exact amount and fee, nonce,
  Ed25519 signature bytes and observed confirmations.
- `/explorer/address/[address]`: confirmed balance and nonce; indexed confirmed
  transfer history with pagination and explicit reorganization recovery.
- `/explorer/transactions`: complete canonical transfer feed with server pagination,
  snapshot cutoff, reorganization recovery and pause/resume polling.
- `/explorer/mempool`: up to 20 pending transfers, total count, encoded pool bytes,
  explicit truncation and volatile-state semantics, with pause/resume and retry.
- `/explorer/search?q=…`: resolve hashes against block, transaction and account
  namespaces. Heights route directly; `block:`, `tx:` and `address:` select a type.
- `/explorer/validators` and `/explorer/validators/[identity]`: explain why the
  current PoW protocol has no validator set or staking records.

Automatic refresh polls every 12 seconds while visible, with pause/resume,
manual retry and tip-change notifications. No WebSocket connection is implied.
Full hash copying, keyboard focus, semantic tables, reduced motion, mobile table
scrolling and explicit loading/error/empty states are included. Interactive reads
require JavaScript; server-rendered navigation and consensus notes remain readable.

## Checks and reproducible screenshots

```powershell
npm test
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
npm run screenshots
```

Playwright starts an isolated demo app on port 3100. Close any other instance using
this app's development lock first. It tests explorer navigation, pagination,
clipboard, invalid/missing/empty records, simulated disconnected/malformed API
responses, desktop/mobile overflow and axe accessibility. Screenshot tests write
`docs/screenshots/desktop.png` and `mobile.png`; they depict **demo data**. Test
traces for failures are in ignored `test-results/`. Unit tests cover exact u64/u128
values, API parsing, cancellation, bounds, confirmation consistency and failures.
Automated axe checks supplement manual keyboard/visual inspection, not certify it.

## Limitations and roadmap

There are no block byte sizes, protocol version field, global confirmed-transfer
count, time-based statistics, validator
set, or streaming events. These are documented in the
[API contract](docs/api-contract.md), including proposed future contracts. The
chart is indexed by block height, never labeled as transactions over time.

This explorer trusts one node's reported data. It does not verify signatures,
recompute commitments or independently prove canonical inclusion. Reads are not
atomic snapshots. PoW confirmations can change after reorganizations; absence is
unknown, not a rejected transaction. Recent transfers cover up to four nonempty
blocks on the displayed page, not the whole chain or mempool. The address balance
does not include pending transfers. The explorer routes are read-only. The separate
`/wallet` flow prepares requests and submits explicitly reviewed, signed transfers;
private keys and signing remain in the CLI. `/mining` has separate local controls.

Future work: pinned snapshot
reads, backend-derived time statistics for timed networks, event streaming with sequence/reorg semantics, and independent
cryptographic verification. Core changes require coordination with its owner.

[Architecture](docs/architecture.md) · [Design direction](docs/design-direction.md)

![RubikScan desktop — synthetic demonstration data](docs/screenshots/desktop.png)

### Local mining controls

`npm run local:coin -- --external` starts a separate reference CPU worker with
the protected job API. Start/Stop enables or cancels its jobs. The panel identifies
external mode and hides built-in CPU settings/measurements. The normal config and
reward address are preserved; use the command without this flag for built-in CPU.
`npm run test:worker` checks the isolated external-worker stack.
See [worker protocol](../docs/worker-api.md).

The launcher also monitors its CPU/CUDA worker over IPC. The panel displays process
activity, last report, stale status and fixed error explanations. A failed worker
pauses jobs while keeping the page available; restart the launcher after checking
its log. `GET /api/mining/worker` has the same local access checks as control and
exposes no raw log text, token or filesystem path. Standalone workers are not
monitored by this launcher. These observations are not GPU hashrate.

`npm run local` enables `/mining` start/stop and CPU workload settings for **node2 only**.
It generates an ephemeral 256-bit server capability, starts all services on loopback,
and supplies the capability only to server processes. The public address filter does
not change the controlled miner. Node1 and node3 remain unaffected.

The control API is disabled without `RUBIK_MINING_CONTROL_TOKEN` and in demo mode.
For manual local setup, use the same 64-hex secret in the Rust and Next.js server
environments, `RUBIK_MINING_NODE_URL` for the target loopback HTTP node and
`RUBIK_CONTROL_ORIGIN=http://localhost:3000`. Never use a `NEXT_PUBLIC_` secret.
Bind Next.js to loopback when enabling controls; this is not an authenticated public
operator service. Host/Origin checks prevent browser cross-site requests, not access
by arbitrary clients to a publicly exposed server. Do not deploy with this secret.

Start/stop and settings are acknowledged by the node actor, apply to the running
process, and revert to config on restart. CPU settings: 1–4096 hashes per interval,
10–60000 ms interval. Presets only fill the form; Apply settings sends it.
This budget is neither measured hashrate nor a CPU percentage. Stop keeps network
sync running. A timeout means unknown outcome: check state before retrying.
The protected control response supplies actual hash attempts, average H/s while
enabled, locally found blocks, enabled time and uptime. The panel polls every five
seconds. Counts reset on restart; pauses freeze measurements except uptime.
The average includes scheduling/timestamp waits and excludes pauses. Found blocks
may leave the canonical chain; these counters are not reward or network totals.
Older nodes without telemetry still support controls and show measurements unavailable.
An experimental [Windows/NVIDIA GPU worker](../docs/cuda-prototype.md) can be started with `npm run local:coin -- --gpu`; pools are not implemented. Legacy genesis pays transaction fees
only; `local:coin` uses the RubikCoin subsidy and 100-block reward maturity.

### RubickWallet

`/wallet` now supports live read-only RubikCoin balances, locked mining rewards,
paginated confirmed history and an explicitly bounded pending-transfer sample.
Set `RUBIK_WALLET_MODE=live` and point `RUBIK_NODE_URL` at a `rubik_coin_v1` node.
The default legacy `npm run local` fixture does not issue RubikCoin and is rejected
by the wallet; its fees-only behavior described above is unchanged. RubikCoin
genesis has the separate subsidy/maturity policy implemented in the Rust core.

`RUBIK_WALLET_MODE=demo` keeps the synthetic adapter and transfer-form demonstration
separate. Set `RUBIK_WALLET_ORIGIN` to enable preparation and submission of files
signed locally with `rubik-wallet sign-request`; keys remain in the CLI. See
[wallet setup, semantics and tests](docs/wallet.md).


### Monetary and difficulty metadata

RubikScan and `/mining` read `resource=network` through their own proxy/mode. This
combines `/v1/status` and `/v1/monetary` only when tip/height agree, retries one
moving-tip observation and otherwise shows an unavailable state. Network totals
include minted supply, the 42-million cap, locked rewards and next-block subsidy
excluding fees. These are network totals, not a selected miner's earnings.

Amounts use exact integer arithmetic and eight fractional digits only for verified
`rubik_coin_v1` metadata matching a transfer's chain ID or an account observation's
tip. Missing/mismatched metadata retains explicitly labeled base units, including
on older history/account snapshots. Hovering an amount exposes the original atomic
value. Legacy demo fixtures remain fees-only; there is no fabricated RubikCoin demo
supply. Metadata errors do not become zero balances or zero emission.

Mining distinguishes fixed and epoch-retarget policies. Timed mode reports exact
next-block work/target, not initial difficulty bits as current difficulty. Block
detail shows a timestamp only when reported. Older nodes without policy fields
show an explicit unknown policy. A 60-second target is not measured block time.
