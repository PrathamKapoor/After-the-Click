import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {evaluateObligation,type EvidenceRecordView} from '../src/platform/obligations.ts';
const revision='a'.repeat(64);
const ctx={effectId:'effect',correlationScope:'job',correlationKey:'key',operation:'checkout',expectedRevisionDigest:revision,actualRevisionDigest:revision};
function ev(kind:string,evidence:EvidenceRecordView[],extra={}) {return evaluateObligation(JSON.stringify({effect:'checkout',expectation:kind}),evidence,{...ctx,...extra});}
function record(id:string,payload:Record<string,unknown>,extra:Partial<EvidenceRecordView>={}):EvidenceRecordView {
 const scoped={operation:'checkout',correlationKey:'key',...payload};
 return {id,collector:'sqlite',authority:'primary-record',completeness:'full',scope:'job',sourceRevisionDigest:revision,runId:'job',payloadDigest:createHash('sha256').update(JSON.stringify(scoped)).digest('hex'),withdrawn:false,payload:scoped,recordedAt:'2026-01-01T00:00:00Z',effectId:'effect',...extra};
}
const row=()=>record('primary',{rows:[{id:'order-1'}]});
test('revision-bound evaluator excludes missing or foreign source identity, foreign run and modified payload',()=>{
 for(const override of [{sourceRevisionDigest:'b'.repeat(64)},{sourceRevisionDigest:undefined},{runId:'other'},{runId:undefined},{payloadDigest:'0'.repeat(64)}]){
  const foreign={...row(),...override};
  assert.equal(ev('count_at_most_one',[foreign]).verdict,'unresolved');
  assert.equal(ev('count_at_most_one',[foreign,record('independent',{rows:[{id:'order-1'}]})]).verdict,'supported');
 }
});
test('response pair cannot mix identities or imply successful retry without a durable outcome',()=>{
 const good=[{attempt:1,outcomeId:'order-1',operation:'checkout',correlationKey:'key',status:200},{attempt:2,outcomeId:'order-1',operation:'checkout',correlationKey:'key',status:200}];
 const response=(attempts:unknown[])=>record('response',{attempts,collectorProtocol:'http-readback-v1'},{authority:'response',collector:'http',completeness:'partial'});
 assert.equal(ev('no_new_rows_on_repeat',[row(),response(good)]).verdict,'supported');
 assert.equal(ev('no_new_rows_on_repeat',[row(),response([good[0],{...good[1],operation:'other'}])]).verdict,'unresolved');
 assert.equal(ev('no_new_rows_on_repeat',[row(),response([good[0],{...good[1],correlationKey:'foreign'}])]).verdict,'unresolved');
 assert.equal(ev('no_new_rows_on_repeat',[row(),response([good[0],{...good[1],status:503}])]).verdict,'unresolved');
 assert.equal(ev('no_new_rows_on_repeat',[record('empty',{rows:[]}),response(good)]).verdict,'unresolved');
});
test('explicit exactly-once delivery is not established by one persisted row',()=>{
 assert.equal(ev('count_exactly_one',[row()],{obligationKind:'exactly_once'}).verdict,'unresolved');
 assert.equal(ev('count_exactly_one',[row()],{obligationKind:'duplicate_resource'}).verdict,'supported');
 assert.equal(ev('count_exactly_one',[record('two',{rows:[{id:'a'},{id:'b'}]})],{obligationKind:'exactly_once'}).verdict,'contradicted');
});
test('only causal response evidence is cited for withdrawal, zero-count triggers require current attribution',()=>{
 const response=record('response',{collectorProtocol:'http-readback-v1',attempts:[{attempt:1,outcomeId:'order-1',operation:'checkout',correlationKey:'key',status:200}]},{authority:'response',collector:'http',completeness:'partial'});
 assert.deepEqual(ev('count_at_most_one',[row(),response]).usedEvidence,['primary']);
 const zero=record('empty',{rows:[]});
 assert.equal(ev('count_exactly_one',[zero,response],{triggerEstablished:true}).verdict,'unresolved');
 const attributed=ev('count_exactly_one',[zero,response],{triggerEstablished:true,triggerEvidenceIds:['response']});
 assert.equal(attributed.verdict,'contradicted');assert.deepEqual(attributed.usedEvidence,['empty','response']);
 assert.equal(ev('count_exactly_one',[zero,{...response,withdrawn:true}],{triggerEstablished:true,triggerEvidenceIds:['response']}).verdict,'unresolved');
});

import {approvedHttp, approvedReadbacks} from '../src/platform/collector-binding.ts';
test('collector approval rejects ambiguous correlation declarations and duplicate physical query aliases',()=>{
 const digest='a'.repeat(64);
 const sqlite={kind:'sqlite',file:'test.db',table:'records',idColumn:'id',correlationColumn:'request_id',fresh:true};
 const config=(readbacks:unknown[])=>JSON.stringify({version:1,scriptSha256:digest,readbacks});
 assert.equal(approvedReadbacks(config([{...sqlite,id:'one'},{...sqlite,id:'two'}]),'key','checkout').length,0);
 assert.equal(approvedReadbacks(config([{...sqlite,id:'one'},{...sqlite,id:'two',table:'replica'}]),'key','checkout').length,2);
 const http={baseUrl:'http://127.0.0.1:8080',endpoint:'/checkout',correlationField:'request_id',outcomeIdField:'id',body:{},timeoutMs:1000};
 const parse=(h:Record<string,unknown>)=>approvedHttp(JSON.stringify({version:1,http:h}),JSON.stringify(['POST /checkout']),'key','checkout');
 assert.ok(parse(http));
 assert.equal(parse({...http,correlationHeader:'not-approved'}),undefined);
 assert.equal(parse({...http,baseUrl:'http://127.1:8080'}),undefined);
});
