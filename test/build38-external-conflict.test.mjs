import {test} from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cases, openFixture } from '../scripts/external-validation-fixture.mjs';
import { evaluateObligation } from '../src/platform/obligations.ts';

test('external SQLite fixture contradictory complete record observations abstain at evaluator boundary',{timeout:15000},async t=>{
 if(spawnSync('python3',['--version']).error){t.skip('Python unavailable');return;}
 const c=cases.find(x=>x.evidence==='conflicting'), f=await openFixture(c);
 try {
  // Two genuine independent SQL snapshots; the test deliberately presents the
  // stale pre-write snapshot as if it were terminal alongside the current one.
  // This exercises evaluator conflict handling, NOT multi-collector integration.
  const before=f.readRows();
  assert.equal((await f.post(c.input)).status,200);
  assert.equal((await f.post(c.input)).status,200);
  const after=f.readRows();
  assert.equal(before.length,0);
  assert.equal(after.length,1);
  const effectId='independent-purchase', scope='external-fixture-case-105';
  const read=(id,rows)=>{
    const payload={rows,correlationKey:c.input.request_id,operation:'INSERT'};
    return {id,collector:'sqlite',authority:'primary-record',completeness:'full',scope,payloadDigest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),withdrawn:false,payload,recordedAt:'2026-01-01T00:00:00Z',effectId};
  };
  const result=evaluateObligation(JSON.stringify({effect:'purchase',expectation:'count_exactly_one'}),[read('stale-terminal',before),read('actual-terminal',after)],{effectId,correlationScope:scope,correlationKey:c.input.request_id,operation:'INSERT'});
  assert.equal(result.verdict,'unresolved');
  assert.match(result.reason,/conflict|malformed/i);
 } finally {await f.cleanup();}
});
