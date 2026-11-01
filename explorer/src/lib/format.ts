export function formatUnits(value: string): string {
  return BigInt(value).toLocaleString("en-US");
}
export function shorten(value: string): string {
  return `${value.slice(0, 10)}…${value.slice(-8)}`;
}
export type Search = {
  kind: "block" | "tx" | "address" | "hash";
  value: string;
};
export function parseSearch(input: string): Search | null {
  const text = input.trim();
  const match = /^(block|tx|address):(.+)$/i.exec(text);
  const kind = match?.[1].toLowerCase();
  const value = (match?.[2] ?? text).trim();
  const hash = /^[a-f0-9]{64}$/i.test(value);
  const height =
    /^(0|[1-9][0-9]{0,19})$/.test(value) &&
    BigInt(value) <= 18446744073709551615n;
  if (kind === "block" && (height || hash))
    return { kind, value: value.toLowerCase() };
  if ((kind === "tx" || kind === "address") && hash)
    return { kind, value: value.toLowerCase() };
  if (kind) return null;
  if (height && value.length !== 64) return { kind: "block", value };
  return hash ? { kind: "hash", value: value.toLowerCase() } : null;
}
