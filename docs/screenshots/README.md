# Live wallet screenshots — 2026-12-16

These images were captured by the Windows Chromium scenario in
[`explorer/tests/wallet-live/wallet.spec.ts`](../../explorer/tests/wallet-live/wallet.spec.ts)
against the production Next.js build and a real isolated Rust node. They use a
public fixture account, fixed difficulty 1 and RubikCoin testnet issuance.
The browser never receives the fixture signing key; the test process signs the
transaction. Heights, hashes and balances vary with scheduling.

- `wallet-live-desktop.png`: confirmed 1.23456789-coin transfer, spendable balance
  and locked mining rewards, viewport 1440 × 1000, full-page capture.
- `wallet-send-mobile.png`: verified signed JSON awaiting explicit submission,
  viewport 390 × 1000, full-page capture.

The capture used source revision `2b13142a35d8409e4d423a17c92e2e94a346fc98`.
Run `npm run build` and
`npx playwright test --config playwright.wallet-live.config.ts` from `explorer/`
with a current `target/debug/rubik-node.exe` to reproduce the procedure. New
screenshots go into the ignored `explorer/test-results/` directory. See the
[demo guide](../demo.md) for setup, ports and the manual signing flow.
