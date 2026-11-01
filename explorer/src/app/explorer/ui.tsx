"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Search, ArrowRight, Copy, Check } from "lucide-react";
import { parseSearch, shorten } from "@/lib/format";
export function ExplorerProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 8000,
            gcTime: 60000,
            retry: 1,
            refetchOnWindowFocus: true,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
export function SearchBar() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [hint, setHint] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      const parsed = parseSearch(value);
      setHint(
        value.trim()
          ? parsed
            ? parsed.kind === "hash"
              ? "Hash: inspect matching blocks, transfers and accounts"
              : `Search ${parsed.kind}`
            : "Enter a height or 64 hexadecimal characters"
          : "",
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [value]);
  return (
    <div className="scan-search-region">
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = parseSearch(value);
          if (!parsed) {
            setInvalid(true);
            return;
          }
          setInvalid(false);
          router.push(
            parsed.kind === "hash"
              ? `/explorer/search?q=${parsed.value}`
              : `/explorer/${parsed.kind}/${parsed.value}`,
          );
        }}
      >
        <Search size={20} aria-hidden="true" />
        <label className="sr-only" htmlFor="scan-search">
          Search blocks, transactions or addresses
        </label>
        <input
          id="scan-search"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          placeholder="Block height, transaction hash or address"
          maxLength={80}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="search-help"
          aria-invalid={invalid}
        />
        <button type="submit">
          Search <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
      <div id="search-help" className="scan-search-help" aria-live="polite">
        {invalid
          ? "Invalid search. Enter a block height or a 64-character hexadecimal value."
          : hint ||
            "Search the observed chain. Use block:, tx: or address: for a direct lookup."}
      </div>
    </div>
  );
}
export function HashValue({
  value,
  kind,
  full = false,
}: {
  value: string;
  kind?: "block" | "tx" | "address";
  full?: boolean;
}) {
  const [state, setState] = useState("");
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(""), 2200);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <span className={`scan-hash ${full ? "full" : ""}`}>
      {kind ? (
        <Link href={`/explorer/${kind}/${value}`} title={value}>
          {full ? value : shorten(value)}
        </Link>
      ) : (
        <span title={value}>{full ? value : shorten(value)}</span>
      )}
      <button
        aria-label={`Copy ${value}`}
        title="Copy full value"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState("Copied");
          } catch {
            setState("Copy unavailable; select the full value");
          }
        }}
      >
        {state === "Copied" ? (
          <Check size={13} aria-hidden="true" />
        ) : (
          <Copy size={13} aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" role="status">
        {state}
      </span>
    </span>
  );
}
export function Fields({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="scan-fields">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Notice({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="scan-notice" role="status">
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
export function Loading() {
  return (
    <div className="scan-loading" role="status">
      <span>Reading node data…</span>
      <div />
      <div />
      <div />
    </div>
  );
}
