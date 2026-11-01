import type { Metadata } from "next";
import Link from "next/link";
import { ScanLine, ArrowUpRight } from "lucide-react";
import { ExplorerProvider, SearchBar } from "./ui";
import "./explorer.css";
export const metadata: Metadata = {
  title: "RubikScan — RubikChain Explorer",
  description:
    "Inspect blocks, signed transfers and account state from a RubikChain node.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <ExplorerProvider>
      <a className="skip-link" href="#scan-main">
        Skip to explorer
      </a>
      <div className="scan-shell">
        <header className="scan-header">
          <Link href="/explorer" className="scan-brand">
            <ScanLine size={27} strokeWidth={1.6} aria-hidden="true" />
            RubikScan<span>.</span>
          </Link>
          <nav aria-label="Explorer navigation">
            <Link href="/explorer">Explorer</Link>
            <Link href="/explorer/transactions">Transactions</Link>
            <Link href="/explorer/mempool">Mempool</Link>
            <Link href="/explorer/validators">Consensus</Link>
            <a href="https://github.com/Senki2009/RubiKChain/blob/main/docs/api.md">
              API <ArrowUpRight size={13} aria-hidden="true" />
            </a>
            <Link href="/">
              RubikChain <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
          </nav>
        </header>
        <SearchBar />
        <main id="scan-main">{children}</main>
        <footer className="scan-footer">
          <p>
            RubikScan <span>/</span> Experimental infrastructure, inspectable.
          </p>
          <a href="https://github.com/Senki2009/RubiKChain">
            Source & protocol <ArrowUpRight size={14} aria-hidden="true" />
          </a>
          <p>Read-only · PoW confirmations can change.</p>
        </footer>
        <noscript>
          <p className="scan-notice">
            JavaScript is required for explorer queries and automatic refresh.
            Read the linked API documentation for direct node access.
          </p>
        </noscript>
      </div>
    </ExplorerProvider>
  );
}
