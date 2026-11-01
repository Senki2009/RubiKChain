import Link from "next/link";
export default function Page() {
  return (
    <section className="scan-section consensus-page">
      <h1>Work, verified.</h1>
      <p className="scan-lead">
        RubikChain uses fixed-difficulty SHA-256 Proof-of-Work.
      </p>
      <div className="scan-notice">
        <h2>No validator set</h2>
        <p>
          The current protocol has miners, cumulative-work fork choice and
          Ed25519 transfers. Validator identities, stake, slashing and economic
          finality are not implemented. There are no validator records to
          inspect.
        </p>
      </div>
      <h2>What you can inspect</h2>
      <p>
        Each block exposes its miner address, target, nonce, transaction
        commitment and state root. Confirmations measure inclusion in the
        observed canonical chain; they are not irreversible finality.
      </p>
      <Link className="scan-button" href="/explorer">
        Inspect the canonical chain
      </Link>
    </section>
  );
}
