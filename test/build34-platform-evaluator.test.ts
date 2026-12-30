import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateObligation, EVALUATOR_VERSION, type EvidenceRecordView } from '../src/platform/obligations.ts';
const context = {effectId:'effect', correlationScope:'job'};
const r = (payload: Record<string, unknown>, overrides: Partial<EvidenceRecordView> = {}): EvidenceRecordView => ({id:'read',collector:'sqlite',authority:'primary-record',completeness:'full',scope:'job',payloadDigest:'a'.repeat(64),withdrawn:false,payload,recordedAt:'2026-01-01T00:00:00Z',effectId:'effect',...overrides});
const obs = (rows: unknown[], overrides: Partial<EvidenceRecordView> = {}) => r({rows}, overrides);
const rsp = (attempts: unknown[], overrides: Partial<EvidenceRecordView> = {}) => r({attempts}, {authority:'response',collector:'http',id:'response',...overrides});
const ev = (expectation:string, evidence: EvidenceRecordView[], ctx: Parameters<typeof evaluateObligation>[2]=context) => evaluateObligation(JSON.stringify({effect:'booking',expectation}), evidence,ctx);
const row = {id:'1'};
const pair = [{attempt:1,outcomeId:'a'},{attempt:2,outcomeId:'a'}];
test('Build 34 evaluator version, nested data and key-order canonicality', () => {
  assert.equal(EVALUATOR_VERSION,'atc-eval-6');
  assert.equal(ev('same_value_on_repeat',[r({valueBefore:{state:{status:'pending'}},valueAfter:{state:{status:'paid'}}})]).verdict,'contradicted');
  assert.equal(ev('same_value_on_repeat',[r({valueBefore:{state:{x:1,y:2}},valueAfter:{state:{y:2,x:1}}})]).verdict,'supported');
  assert.equal(ev('same_value_on_repeat',[r({valueBefore:[{x:1}],valueAfter:[{x:2}]})]).verdict,'contradicted');
  assert.equal(ev('same_value_on_repeat',[r({valueBefore:{x:1},valueAfter:{x:1},observedAtBefore:'bad',observedAtAfter:'bad'})]).verdict,'unresolved');
  assert.equal(ev('same_value_on_repeat',[r({valueBefore:1,valueAfter:1},{completeness:'partial'})]).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[obs([{id:'1',x:1,y:2}]),obs([{id:'1',y:2,x:1}],{id:'read2'})]).verdict,'supported');
});
test('Build 34 malformed, anonymous, duplicate, inconsistent records cannot support', () => {
  for (const rows of [[null],[false],[{name:'anonymous'}],[{id:''}],[{id:'   '}],[{id:1.1}],[row,row]]) {
    assert.equal(ev('count_at_most_one',[obs(rows)]).verdict,'unresolved',JSON.stringify(rows));
  }
  for (const records of [[obs([]),obs([row],{id:'other'})],[obs([row]),obs([{id:'2'}],{id:'other'})],[obs([]),obs([row],{id:'other',completeness:'partial'})]]) {
    assert.equal(ev('count_at_most_one',records).verdict,'unresolved');
  }
  assert.equal(ev('count_exactly_one',[obs([{}])]).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[obs([row])]).verdict,'supported');
  assert.equal(ev('count_at_most_one',[obs([row],{completeness:'partial'})]).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[obs([row,{id:'2'}],{completeness:'partial'})]).verdict,'contradicted');
});
test('Build 34 strict binding and scope apply to response and primary evidence', () => {
  assert.equal(ev('count_at_most_one',[obs([row])],{...context,correlationKey:'expected'}).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[r({rows:[row],correlationKey:'wrong'})],{...context,correlationKey:'expected'}).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[r({rows:[row],correlationKey:'expected'})],{...context,correlationKey:'expected'}).verdict,'supported');
  assert.equal(ev('count_at_most_one',[obs([row])],{...context,operation:'POST /booking'}).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[obs([row])],{...context,expectedRevisionDigest:'abc'}).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[obs([row]),obs([row],{scope:'other'})],{effectId:'effect'}).verdict,'unresolved');
  const foreign = rsp([{attempt:1,outcomeId:'a'},{attempt:2,outcomeId:'b'}],{scope:'foreign'});
  assert.equal(ev('no_new_rows_on_repeat',[obs([row]),foreign]).verdict,'unresolved');
  assert.equal(ev('no_new_rows_on_repeat',[obs([row]),foreign,rsp(pair)]).verdict,'supported');
});
test('Build 34 retry needs explicit matching attempts, no generic response bypass', () => {
  for (const attempts of [[],[{attempt:1}],[{attempt:1,outcomeId:'a'}],[{attempt:1,outcomeId:'a'},{attempt:1,outcomeId:'a'}],[{attempt:1,outcomeId:'a'},{attempt:2}],[{outcomeId:'a'},{outcomeId:'a'}]]) {
    assert.equal(ev('no_new_rows_on_repeat',[obs([row]),rsp(attempts)]).verdict,'unresolved');
  }
  assert.equal(ev('no_new_rows_on_repeat',[obs([row])]).verdict,'unresolved');
  assert.equal(ev('no_new_rows_on_repeat',[obs([row]),rsp(pair)]).verdict,'supported');
  assert.equal(ev('no_new_rows_on_repeat',[obs([row]),rsp([{attempt:1,ticketId:'a'},{attempt:2,ticketId:'b'}])]).verdict,'contradicted');
  assert.equal(ev('no_new_rows_on_repeat',[obs([row,{id:'2'}],{completeness:'partial'})]).verdict,'contradicted');
});
