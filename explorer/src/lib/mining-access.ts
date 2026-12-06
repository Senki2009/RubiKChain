export function allowsMiningAccess(req: Request, write: boolean, origin: string) {
  try {
    const allowed = new URL(origin);
    return allowed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(allowed.hostname)
      && req.headers.get("host") === allowed.host
      && (!write || req.headers.get("origin") === allowed.origin)
      && (!req.headers.has("origin") || req.headers.get("origin") === allowed.origin)
      && req.headers.get("sec-fetch-site") !== "cross-site";
  } catch { return false; }
}
