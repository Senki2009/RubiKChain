import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { allowedRead, phoneServer } from '../scripts/phone-view.mjs';

test('phone read allowlist excludes mutations, encoded paths and other APIs', () => {
  for (const path of ['/wallet', '/explorer', '/explorer/block/12', '/api/wallet?address=abc', '/api/explorer?resource=network', '/_next/static/chunks/test.js']) assert.ok(allowedRead('GET', path), path);
  for (const path of ['/api/mining/control', '/api/wallet/transfer', '/api/mining', '/mining', '//example.com', '/api/wallet/../wallet/transfer', '/%61pi/wallet', '/_next/static/../server', '/api\\wallet', '/.env']) assert.equal(allowedRead('GET', path), false, path);
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'CONNECT']) assert.equal(allowedRead(method, '/api/wallet'), false);
});
test('phone gateway forwards only reads and removes credentials and middleware override headers', async t => {
  const seen = [];
  const backend = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'private=secret' });
    res.end('{"ok":true}');
  }).listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const proxy = phoneServer({ host: '127.0.0.1', port: 0, upstreamPort: backend.address().port }).listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => { proxy.closeAllConnections(); proxy.close(); backend.closeAllConnections(); backend.close(); });
  const request = (path, method = 'GET', headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: proxy.address().port, path, method, headers: { host: '127.0.0.1:0', ...headers } }, res => {
      let body = ''; res.on('data', d => body += d); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }); req.on('error', reject); req.end();
  });
  const result = await request('/api/wallet?address=abc', 'GET', { authorization: 'Bearer secret', cookie: 'session=secret', 'x-middleware-subrequest': 'middleware', 'x-forwarded-host': 'evil.test', rsc: '1' });
  assert.equal(result.status, 200);
  assert.equal(result.headers['set-cookie'], undefined);
  assert.equal(seen[0].url, '/api/wallet?address=abc');
  for (const header of ['authorization', 'cookie', 'x-middleware-subrequest', 'x-forwarded-host']) assert.equal(seen[0].headers[header], undefined);
  assert.equal(seen[0].headers.rsc, '1');
  for (const [path, method, headers] of [
    ['/api/wallet/transfer', 'POST', {}], ['/api/mining/control', 'GET', {}],
    ['/api/explorer', 'POST', {}], ['/wallet', 'GET', { host: 'evil.test' }],
  ]) assert.equal((await request(path, method, headers)).status, 403);
  assert.equal(seen.length, 1, 'blocked requests must never reach the application');
});
