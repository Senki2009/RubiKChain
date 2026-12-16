import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeResources, parseResourceOptions } from '../lib/resource-analysis.mjs';

const at = seconds => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString();
const sample = (seconds, height, rss, extra = {}) => ({at:at(seconds), nodes:[{
  name:'source', generation:1, pid:10, height, rss_bytes:rss, database_bytes:100, ...extra,
}]});
const report = resources => ({version:2, status:'passed', resources});

test('height windows are explicit, inclusive u64 ranges without lossy numeric parsing', () => {
  assert.deepEqual(parseResourceOptions(['one.json', 'two.json']), {files:['one.json', 'two.json'], window:null});
  assert.deepEqual(parseResourceOptions(['--from-height', '0', 'one.json', '--to-height', '18446744073709551615']),
    {files:['one.json'], window:{from:'0', to:'18446744073709551615'}});
  for (const args of [[], ['--from-height', '1', 'a'], ['--to-height', '1', 'a'],
    ['a', '--from-height', '3', '--to-height', '2'], ['--from-height'], ['--other', 'a'],
    ['a', '--from-height', '1', '--from-height', '1', '--to-height', '2']]) {
    assert.throws(() => parseResourceOptions(args));
  }
  for (const value of ['-1', '01', '1.5', '1e3', '18446744073709551616']) {
    assert.throws(() => parseResourceOptions(['a', '--from-height', value, '--to-height', value]));
  }
});

test('process spans include actual sampled heights and keep reused PIDs separate', () => {
  const data = report([sample(0, '100', 200), sample(10, '120', 400, {database_bytes:300}),
    sample(20, '121', 250, {database_bytes:300}), sample(30, '121', 150, {generation:2})]);
  const result = analyzeResources(data);
  assert.equal(result.observations, 4); assert.equal(result.selected_observations, 4);
  const [first, restarted] = result.instances;
  assert.equal(first.first_height, '100'); assert.equal(first.last_height, '121');
  assert.equal(first.height_delta, '21'); assert.equal(first.observation_span_ms, 20000);
  assert.equal(first.rss_delta_bytes, 50); assert.equal(first.max_rss_bytes, 400);
  assert.equal(first.database_delta_bytes, 200); assert.equal(first.samples, 3);
  assert.equal(restarted.samples, 1); assert.equal(restarted.observation_span_ms, 0);
  assert.equal(restarted.rss_delta_bytes, 0); assert.equal(restarted.height_delta, '0');
  assert.equal(restarted.first_rss_bytes, 150);
});

test('height filtering uses real samples without interpolation or combining restarts', () => {
  const data = report([sample(0, '99', 100), sample(10, '101', 200), sample(20, '103', 300),
    sample(30, '104', 400), sample(40, '103', 150, {generation:2})]);
  const result = analyzeResources(data, {from:'100', to:'103'});
  assert.equal(result.observations, 5); assert.equal(result.selected_observations, 3);
  assert.equal(result.instances.length, 2);
  const row = result.instances[0];
  assert.equal(row.first_height, '101'); assert.equal(row.last_height, '103');
  assert.equal(row.observation_span_ms, 10000); assert.equal(row.rss_delta_bytes, 100);
  assert.deepEqual(analyzeResources(data, {from:'105', to:'106'}).instances, []);
});

test('height regression and large exact heights do not masquerade as positive chain growth', () => {
  const result = analyzeResources(report([sample(0, '9007199254740995', 200),
    sample(10, '9007199254740993', 220), sample(20, '9007199254740994', 230)]));
  const row = result.instances[0];
  assert.equal(row.height_delta, '-1'); assert.equal(row.observed_height_regressions, 1);
  assert.equal(row.min_height, '9007199254740993'); assert.equal(row.max_height, '9007199254740995');
});

test('failed sampling rounds are unavailable including their partial observations', () => {
  const result = analyzeResources(report([{...sample(0, '1', 500), error:'sampling failed'},
    sample(10, '2', 200)]));
  assert.equal(result.sample_rounds, 2); assert.equal(result.unavailable_rounds, 1);
  assert.equal(result.observations, 1); assert.equal(result.instances[0].max_rss_bytes, 200);
  assert.deepEqual(analyzeResources(report([{at:at(0), error:'unsupported'}])).instances, []);
});

test('malformed observations fail even when outside the selected height window', () => {
  const invalid = [report([sample(10, '1', 100), sample(0, '2', 200)]),
    report([{...sample(0, '1', 100), at:'bad'}]),
    report([sample(0, '1', 100), sample(10, '2', 200, {pid:11})]),
    report([{at:at(0), nodes:[...sample(0, '1', 100).nodes, ...sample(0, '1', 100).nodes]}]),
    {version:1, resources:[]}, {version:2}];
  for (const extra of [{generation:undefined}, {generation:0}, {pid:0}, {name:''},
    {rss_bytes:0}, {rss_bytes:NaN}, {database_bytes:-1}, {height:1}, {height:'01'}]) {
    invalid.push(report([sample(0, '1', 100, extra)]));
  }
  for (const data of invalid) assert.throws(() => analyzeResources(data, {from:'100', to:'200'}));
});

test('CLI preserves each report status and identity and fails without partial JSON', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'rubik-resource-analysis-'));
  const cli = fileURLToPath(new URL('../summarize-network-resources.mjs', import.meta.url));
  try {
    const passed = resolve(directory, 'passed.json'), failed = resolve(directory, 'failed.json');
    writeFileSync(passed, JSON.stringify(report([sample(0, '1', 100)])));
    writeFileSync(failed, JSON.stringify({...report([sample(0, '1', 900)]), status:'failed'}));
    const output = JSON.parse(execFileSync(process.execPath, [cli, passed, failed], {encoding:'utf8', windowsHide:true}));
    assert.equal(output.reports.length, 2); assert.equal(output.reports[1].status, 'failed');
    assert.equal(output.reports[0].resources.instances[0].max_rss_bytes, 100);
    assert.equal(output.reports[1].resources.instances[0].max_rss_bytes, 900);
    assert.notEqual(output.reports[0].report_sha256, output.reports[1].report_sha256);
    const bad = spawnSync(process.execPath, [cli, passed, resolve(directory, 'missing.json')],
      {encoding:'utf8', windowsHide:true});
    assert.equal(bad.status, 1); assert.equal(bad.stdout, ''); assert.match(bad.stderr, /ENOENT/);
  } finally {
    // The exact temporary directory returned by mkdtempSync is owned by this test.
    assert.ok(directory.startsWith(resolve(tmpdir(), 'rubik-resource-analysis-')));
    rmSync(directory, {recursive:true, force:true});
  }
});
