import assert from 'node:assert/strict';

function height(value) {
  assert.equal(typeof value, 'string', 'Height must be a decimal string');
  assert.match(value, /^(0|[1-9][0-9]*)$/, 'Invalid height');
  const parsed = BigInt(value);
  assert.ok(parsed <= (1n << 64n) - 1n, 'Height exceeds u64');
  return parsed;
}

export function parseResourceOptions(args) {
  const files = [], bounds = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--from-height' || arg === '--to-height') {
      const key = arg === '--from-height' ? 'from' : 'to';
      assert.equal(bounds[key], undefined, `Duplicate option: ${arg}`);
      bounds[key] = args[++i];
      height(bounds[key]);
    } else {
      assert.ok(!arg.startsWith('-'), `Unknown option: ${arg}`);
      files.push(arg);
    }
  }
  assert.ok(files.length > 0, 'Provide at least one report.json path');
  assert.equal(bounds.from === undefined, bounds.to === undefined, 'Provide both height bounds');
  if (bounds.from !== undefined) assert.ok(height(bounds.from) <= height(bounds.to), 'Reversed height bounds');
  return {files, window:bounds.from === undefined ? null : bounds};
}

// Analyze each report separately. A generation identifies a process lifetime;
// equal PIDs in different generations (or reports) do not identify one process.
export function analyzeResources(report, window = null) {
  assert.equal(report.version, 2, 'Resource analysis requires a version 2 report');
  assert.ok(Array.isArray(report.resources), 'Missing resource samples');
  const from = window === null ? 0n : height(window.from);
  const to = window === null ? (1n << 64n) - 1n : height(window.to);
  assert.ok(from <= to, 'Reversed height bounds');
  const identities = new Map(), rows = new Map();
  let previousTime = -Infinity, unavailable = 0, observations = 0, selected = 0;
  for (const sample of report.resources) {
    assert.equal(typeof sample.at, 'string', 'Missing sample timestamp');
    const time = Date.parse(sample.at);
    assert.ok(Number.isFinite(time) && time >= previousTime, 'Invalid or unordered sample timestamp');
    previousTime = time;
    // An error marks the entire round unavailable, including any partial data.
    if (sample.error) { unavailable++; continue; }
    assert.ok(Array.isArray(sample.nodes), 'Missing sampled nodes');
    const seen = new Set();
    for (const node of sample.nodes) {
      assert.ok(typeof node.name === 'string' && node.name.length > 0, 'Missing node name');
      assert.ok(Number.isSafeInteger(node.generation) && node.generation > 0, 'Invalid generation');
      assert.ok(Number.isSafeInteger(node.pid) && node.pid > 0, 'Invalid PID');
      assert.ok(Number.isSafeInteger(node.rss_bytes) && node.rss_bytes > 0, 'Invalid RSS');
      assert.ok(Number.isSafeInteger(node.database_bytes) && node.database_bytes >= 0, 'Invalid database size');
      const currentHeight = height(node.height);
      const key = JSON.stringify([node.name, node.generation]);
      assert.ok(!seen.has(key), 'Duplicate process in a sample'); seen.add(key);
      if (identities.has(key)) assert.equal(identities.get(key), node.pid, 'PID changed without a process generation');
      else identities.set(key, node.pid);
      observations++;
      if (currentHeight < from || currentHeight > to) continue;
      selected++;
      let row = rows.get(key);
      if (!row) {
        row = {name:node.name, generation:node.generation, pid:node.pid, samples:0,
          first_at:sample.at, last_at:sample.at, first_height:node.height, last_height:node.height,
          min_height:node.height, max_height:node.height, observed_height_regressions:0,
          first_rss_bytes:node.rss_bytes, last_rss_bytes:node.rss_bytes,
          min_rss_bytes:node.rss_bytes, max_rss_bytes:node.rss_bytes,
          first_database_bytes:node.database_bytes, last_database_bytes:node.database_bytes,
          max_database_bytes:node.database_bytes};
        rows.set(key, row);
      }
      if (currentHeight < BigInt(row.last_height)) row.observed_height_regressions++;
      row.samples++; row.last_at = sample.at; row.last_height = node.height;
      if (currentHeight < BigInt(row.min_height)) row.min_height = node.height;
      if (currentHeight > BigInt(row.max_height)) row.max_height = node.height;
      row.last_rss_bytes = node.rss_bytes; row.last_database_bytes = node.database_bytes;
      row.min_rss_bytes = Math.min(row.min_rss_bytes, node.rss_bytes);
      row.max_rss_bytes = Math.max(row.max_rss_bytes, node.rss_bytes);
      row.max_database_bytes = Math.max(row.max_database_bytes, node.database_bytes);
    }
  }
  return {sample_rounds:report.resources.length, unavailable_rounds:unavailable,
    observations, selected_observations:selected,
    instances:[...rows.values()].map(row => ({...row,
      observation_span_ms:Date.parse(row.last_at) - Date.parse(row.first_at),
      height_delta:(BigInt(row.last_height) - BigInt(row.first_height)).toString(),
      rss_delta_bytes:row.last_rss_bytes - row.first_rss_bytes,
      database_delta_bytes:row.last_database_bytes - row.first_database_bytes}))};
}
