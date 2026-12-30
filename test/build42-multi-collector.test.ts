import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateObligation,type EvidenceRecordView} from '../src/platform/obligations.ts';
const ctx={effectId:'effect',operation:'/checkout',correlationKey:'r1',correlationScope:'job'};
const pred=JSON.stringify({effect:'/checkout',expectation:'count_at_most_one'});
function r(id:string,table:string,rows:unknown[],completeness:'full'|'partial'='full'):EvidenceRecordView {
 return {id,collector:'sqlite',authority:'primary-record',completeness,scope:'job',payloadDigest:'0'.repeat(64),withdrawn:false,recordedAt:'2026-01-01T00:00:00Z',effectId:'effect',payload:{collectorId:id,table,rows,operation:'/checkout',correlationKey:'r1'}};
}
test('two explicitly scoped collector mappings may agree across physical tables, disagreement remains unresolved',()=>{
 assert.equal(evaluateObligation(pred,[r('primary','orders',[{id:'a'}]),r('mirror','replica',[{id:'a'}])],ctx).verdict,'supported');
 assert.equal(evaluateObligation(pred,[r('primary','orders',[{id:'a'}]),r('mirror','replica',[{id:'b'}])],ctx).verdict,'unresolved');
 assert.equal(evaluateObligation(pred,[r('primary','orders',[{id:'a'}]),r('mirror','replica',[{id:'a'}])],{...ctx,correlationKey:undefined}).verdict,'unresolved');
});
test('invalid partial cannot poison unaffected complete read or valid contradiction; complete malformed stays unresolved',()=>{
 const partial=r('bad','orders',[null],'partial');
 const supported=evaluateObligation(pred,[r('primary','orders',[{id:'a'}]),partial],ctx);
 assert.equal(supported.verdict,'supported');assert.ok(!supported.usedEvidence.includes('bad'));assert.match(supported.limitations.join(' '),/Excluded invalid incomplete/);
 assert.equal(evaluateObligation(pred,[r('primary','orders',[{id:'a'},{id:'b'}]),partial],ctx).verdict,'contradicted');
 assert.equal(evaluateObligation(pred,[partial],ctx).verdict,'unresolved');
 assert.equal(evaluateObligation(pred,[r('primary','orders',[{id:'a'}]),r('bad','orders',[null])],ctx).verdict,'unresolved');
});
