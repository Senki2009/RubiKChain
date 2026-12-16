import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSoakOptions, summarizeResources} from '../lib/soak-report.mjs';

test('bounded soak modes reject ambiguous or unbounded requests', () => {
  assert.deepEqual(parseSoakOptions([]),{transfers:false,epochs:3,minutes:null,drainSeconds:180});
  assert.deepEqual(parseSoakOptions(['--transfers']),{transfers:true,epochs:4,minutes:null,drainSeconds:180});
  assert.deepEqual(parseSoakOptions(['--epochs','6','--transfers']),{transfers:true,epochs:6,minutes:null,drainSeconds:180});
  assert.deepEqual(parseSoakOptions(['--minutes','10']),{transfers:true,epochs:4,minutes:10,drainSeconds:180});
  for (const seconds of [30,600,900]) assert.deepEqual(
    parseSoakOptions(['--drain-seconds',String(seconds),'--minutes','30']),
    {transfers:true,epochs:4,minutes:30,drainSeconds:seconds});
  for (const args of [['--minutes'],['--minutes','4'],['--minutes','61'],['--minutes','Infinity'],
    ['--minutes','1e1'],['--minutes','05'],['--epochs','7'],['--transfers','--epochs','3'],
    ['--minutes','10','--epochs','4'],['--transfers','--transfers'],['--other'],
    ['--minutes','10','--minutes','20'], ['--drain-seconds','600'],
    ['--transfers','--drain-seconds','600'], ['--minutes','10','--drain-seconds'],
    ['--minutes','10','--drain-seconds','29'], ['--minutes','10','--drain-seconds','901'],
    ['--minutes','10','--drain-seconds','1e2'],
    ['--minutes','10','--drain-seconds','600','--drain-seconds','600']]) assert.throws(() => parseSoakOptions(args));
});

const sample = (at,generation,rss,database = 100) => ({at,nodes:[{
  name:'source',pid:10,generation,rss_bytes:rss,database_bytes:database,
}]});
test('resource report preserves observed peaks and separates restarts even if PID is reused', () => {
  const result = summarizeResources([sample('a',1,200),sample('b',1,400,300),
    {at:'c',nodes:[],error:'unavailable'},sample('d',1,250,300),sample('e',2,150,300)]);
  assert.equal(result.sample_rounds,5); assert.equal(result.unavailable_rounds,1);
  assert.equal(result.instances.length,2);
  const [first,second] = result.instances;
  assert.equal(first.samples,3); assert.equal(first.max_rss_bytes,400);
  assert.equal(first.rss_delta_bytes,50); assert.equal(first.database_delta_bytes,200);
  assert.equal(first.first_at,'a'); assert.equal(first.last_at,'d');
  assert.equal(second.samples,1); assert.equal(second.rss_delta_bytes,0);
  assert.equal(second.first_database_bytes,300);
});

test('missing resource readings stay unavailable instead of becoming zero usage', () => {
  assert.deepEqual(summarizeResources([{at:'a',nodes:[],error:'unsupported'}]),
    {sample_rounds:1,unavailable_rounds:1,instances:[]});
  assert.throws(() => summarizeResources([sample('a',1,undefined)]));
  assert.throws(() => summarizeResources([sample('a',1,100),
    {at:'b',nodes:[{...sample('b',1,100).nodes[0],pid:11}]}]));
});
