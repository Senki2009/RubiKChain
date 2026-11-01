import { Structure } from "@/components/structure";

const source = "https://github.com/Senki2009/RubiKChain";

function Arrow({ diagonal = false }: { diagonal?: boolean }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{diagonal ? <path d="M6 18 18 6M6 6h12v12" /> : <path d="M4 12h16m-6-6 6 6-6 6" />}</svg>;
}

function Mark() {
  return <svg width="30" height="34" viewBox="0 0 30 34" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m15 1 14 8v16l-14 8-14-8V9L15 1Zm0 16L1 9m14 8 14-8M15 17v16M8 5l14 8v16M22 5 8 13v16M1 17l14 8 14-8" /></svg>;
}

export default function Home() {
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <div className="site-shell">
      <header className="site-header flex items-center justify-between">
        <a href="/" className="brand" aria-label="RubikChain home"><Mark /><span>RubikChain<span className="brand-period">.</span></span></a>
        <nav aria-label="Main navigation" className="flex items-center">
          <a href={`${source}/blob/main/docs/protocol.md`}>Protocol</a>
          <a href="/explorer">Explorer</a>
          <a href={source} className="source-link">GitHub <Arrow diagonal /></a>
        </nav>
      </header>
      <main id="main">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <h1 id="hero-title">A chain.<br />Every part<br /><span>connected.</span></h1>
            <p className="hero-intro">An experimental blockchain, built in Rust.<br className="desktop-break" /> From a signed transfer to a verified block,<br className="desktop-break" /> explore how the pieces fit together.</p>
            <div className="hero-actions flex flex-wrap items-center">
              <a className="primary-action" href={`${source}/blob/main/docs/protocol.md`}>Read the protocol <Arrow diagonal /></a>
              <a className="secondary-action" href={source}>Read the source <Arrow diagonal /></a>
            </div>
            <p className="project-status"><span aria-hidden="true" />Experimental. Local implementation. In development.</p>
          </div>
          <Structure />
        </section>
        <section className="protocol-strip" aria-label="Implementation facts">
          <div className="strip-intro">Engineered to be<br />{" "}<strong>understood.</strong></div>
          <dl><div><dt>IMPLEMENTATION</dt><dd>Rust</dd></div><div><dt>CONSENSUS</dt><dd>SHA-256 PoW</dd></div><div><dt>TRANSACTIONS</dt><dd>Ed25519 signed</dd></div><div><dt>NETWORK STAGE</dt><dd>Local prototype</dd></div></dl>
        </section>
      </main>
      <footer className="site-footer flex flex-wrap items-center justify-between"><p>An open experiment in blockchain engineering.</p><a href={`${source}/blob/main/docs/architecture.md`}>Architecture & roadmap <Arrow diagonal /></a><span className="footer-brand">R / C</span></footer>
    </div>
  </>;
}
