import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { networkInterfaces } from 'node:os';

// Explicit public read surface. Never forward arbitrary Next routes or headers.
export function allowedRead(method, target) {
  if (!['GET', 'HEAD'].includes(method) || !target?.startsWith('/') || target.startsWith('//')) return false;
  const path = target.split('?')[0];
  if (/[\\%]/.test(path) || path.split('/').some(p => p === '.' || p === '..')) return false;
  return path === '/' || path === '/wallet' || path === '/explorer'
    || /^\/explorer\/(transactions|mempool|search|validators)$/.test(path)
    || /^\/explorer\/(block|tx|address|validators)\/[a-zA-Z0-9:_-]+$/.test(path)
    || ['/api/explorer', '/api/wallet', '/favicon.ico'].includes(path)
    || /^\/_next\/static\/[a-zA-Z0-9_./@-]+$/.test(path);
}
export function phoneServer({ host, port = 3001, upstreamPort = 3000 }) {
  const server = http.createServer((req, res) => {
    const deny = (status, message) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }); res.end(message); };
    if (req.headers.host !== `${host}:${port}` || !allowedRead(req.method, req.url)) {
      deny(403, 'Доступ с телефона: только просмотр обозревателя и баланса. Управление доступно на ПК.');
      return;
    }
    if (req.headers['transfer-encoding'] || (req.headers['content-length'] && req.headers['content-length'] !== '0')) {
      deny(400, 'Read requests must not contain a body.'); return;
    }
    if (req.url === '/') { res.writeHead(302, { Location: '/explorer' }); res.end(); return; }
    const headers = { host: 'localhost:3000' };
    for (const name of ['accept', 'accept-language', 'rsc', 'next-router-state-tree', 'next-router-prefetch', 'next-router-segment-prefetch']) {
      if (req.headers[name]) headers[name] = req.headers[name];
    }
    const upstream = http.request({ hostname: '127.0.0.1', port: upstreamPort, path: req.url, method: req.method, headers }, incoming => {
      if (incoming.statusCode >= 300 && incoming.statusCode < 400) {
        incoming.resume(); deny(502, 'Unexpected upstream redirect.'); return;
      }
      const safeHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
      for (const name of ['content-type', 'content-length', 'content-encoding', 'vary']) {
        if (incoming.headers[name]) safeHeaders[name] = incoming.headers[name];
      }
      res.writeHead(incoming.statusCode ?? 502, safeHeaders);
      incoming.on('error', () => res.destroy());
      incoming.pipe(res);
    });
    upstream.setTimeout(15000, () => upstream.destroy());
    upstream.on('error', () => { if (!res.headersSent) deny(502, 'Узел или сайт недоступен. Запустите npm run local:coin на ПК.'); else res.destroy(); });
    res.on('close', () => upstream.destroy());
    upstream.end();
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.maxConnections = 64;
  server.on('upgrade', (_req, socket) => socket.destroy());
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [host, ...extra] = process.argv.slice(2);
  const privateV4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
  const local = Object.values(networkInterfaces()).flat().some(a => a?.family === 'IPv4' && !a.internal && a.address === host);
  if (extra.length || !local || !privateV4.test(host)) throw Error('Usage: npm run phone -- <local private IPv4 address>');
  const server = phoneServer({ host });
  server.listen(3001, host, () => console.log(`Read-only phone view: http://${host}:3001/explorer\nWallet: http://${host}:3001/wallet\nMining controls and transfers are blocked on this port. Ctrl+C stops phone access.`));
  const stop = () => { server.close(); server.closeAllConnections(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
