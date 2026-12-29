import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { judgeDigest } from '../src/judge-contract.ts';
import { replayLibrary } from '../src/library-replay.ts';
import type { LibraryReplay } from '../src/library-replay.ts';

const capture:LibraryReplay=JSON.parse(readFileSync(new URL('../fixtures/library-runtime/recorded-replay-v1.json',import.meta.url),'utf8'));

test('recorded library capture can be verified and reevaluated with bounded evidence',async()=>{
  const {digest,...body}=capture;
  assert.equal(await judgeDigest(body),digest);
  const both=['reservation','pickup'];
  const full=replayLibrary(capture,'saved',both,1,'ready',0);
  assert.equal(full.comparison.finding,'Regression');
  assert.deepEqual(full.actions,[]);
  assert.deepEqual(full.releases.map(side=>side.records.filter(record=>record.effect==='pickup').length),[1,2]);
  assert.equal(replayLibrary(capture,'saved',both,2,'ready',0).comparison.finding,'No alert');
  assert.equal(replayLibrary(capture,'closed',both,1,'ready',0).comparison.finding,'No alert');
  assert.equal(replayLibrary(capture,'late_save',both,1,'ready',0).comparison.finding,'Regression');
  assert.equal(replayLibrary(capture,'late_stop',both,1,'ready',0).comparison.finding,'No alert');
  const investigated=replayLibrary(capture,'saved',['pickup'],1,'investigate',2);
  assert.equal(investigated.comparison.finding,'Regression');
  assert.deepEqual(investigated.actions.map(({effect,cost,observed,remaining})=>({effect,cost,observed,remaining})),
    [{effect:'pickup',cost:2,observed:[1,2],remaining:0}]);
  for(const [mode,budget] of [['investigate',1],['withheld',4]] as const){
    const unresolved=replayLibrary(capture,'saved',both,1,mode,budget);
    assert.equal(unresolved.comparison.finding,'Unresolved comparison');
    assert.deepEqual(unresolved.actions,[]);
    assert.ok(unresolved.releases.every(side=>side.records.length===0));
  }
});
