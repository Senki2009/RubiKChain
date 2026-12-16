import assert from 'node:assert/strict';

export function parseSoakOptions(args) {
  let transfers = false, epochs, minutes, drainSeconds;
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    assert.ok(['--transfers','--epochs','--minutes','--drain-seconds'].includes(flag), `Unknown option: ${flag}`);
    assert.ok(!seen.has(flag), `Duplicate option: ${flag}`); seen.add(flag);
    if (flag === '--transfers') { transfers = true; continue; }
    const value = args[++i];
    assert.match(value ?? '', /^(0|[1-9][0-9]*)$/, `Expected integer after ${flag}`);
    if (flag === '--epochs') epochs = Number(value);
    else if (flag === '--minutes') minutes = Number(value);
    else drainSeconds = Number(value);
  }
  if (drainSeconds !== undefined) {
    assert.ok(minutes !== undefined, '--drain-seconds requires --minutes');
    assert.ok(drainSeconds >= 30 && drainSeconds <= 900, 'Drain seconds must be 30..900');
  }
  drainSeconds ??= 180;
  if (minutes !== undefined) {
    assert.ok(minutes >= 5 && minutes <= 60, 'Minutes must be 5..60');
    assert.equal(epochs, undefined, '--minutes cannot be combined with --epochs');
    transfers = true;
  }
  epochs ??= transfers ? 4 : 3;
  assert.ok(epochs >= 2 && epochs <= 6, 'Epochs must be 2..6');
  assert.ok(!transfers || epochs >= 4, 'Transfers need at least four epochs to check fee maturity');
  return {transfers, epochs, minutes:minutes ?? null, drainSeconds};
}

// Group by explicit process generation: a restart (or a reused PID) must not
// turn a high-water observation into an apparent decrease in one process.
export function summarizeResources(samples) {
  const instances = new Map();
  let unavailable = 0;
  for (const sample of samples) {
    if (sample.error) { unavailable++; continue; }
    for (const node of sample.nodes) {
      assert.ok(Number.isSafeInteger(node.rss_bytes) && node.rss_bytes > 0);
      assert.ok(Number.isSafeInteger(node.database_bytes) && node.database_bytes >= 0);
      const key = `${node.name}/${node.generation}`;
      let row = instances.get(key);
      if (!row) {
        row = {name:node.name,generation:node.generation,pid:node.pid,samples:0,
          first_at:sample.at,last_at:sample.at,first_rss_bytes:node.rss_bytes,
          last_rss_bytes:node.rss_bytes,min_rss_bytes:node.rss_bytes,max_rss_bytes:node.rss_bytes,
          first_database_bytes:node.database_bytes,last_database_bytes:node.database_bytes,
          max_database_bytes:node.database_bytes};
        instances.set(key,row);
      }
      assert.equal(row.pid,node.pid,'PID changed without a process generation');
      row.samples++; row.last_at = sample.at;
      row.last_rss_bytes = node.rss_bytes; row.last_database_bytes = node.database_bytes;
      row.min_rss_bytes = Math.min(row.min_rss_bytes,node.rss_bytes);
      row.max_rss_bytes = Math.max(row.max_rss_bytes,node.rss_bytes);
      row.max_database_bytes = Math.max(row.max_database_bytes,node.database_bytes);
    }
  }
  return {sample_rounds:samples.length,unavailable_rounds:unavailable,
    instances:[...instances.values()].map(row => ({...row,
      rss_delta_bytes:row.last_rss_bytes-row.first_rss_bytes,
      database_delta_bytes:row.last_database_bytes-row.first_database_bytes}))};
}
