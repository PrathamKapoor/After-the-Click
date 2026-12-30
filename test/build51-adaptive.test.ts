import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runAdaptiveInvestigation,type AdaptiveCapability,type AdaptiveInput,type AdaptiveObservation} from '../src/platform/adaptive-investigation.ts';
const scope={effectId:'checked-order',operation:'local repeat',revisionDigest:'a'.repeat(64)};
const physical={targetInteractions:2,processLaunches:1,collectorReads:2,wallMs:1000};
const cap=(id:string,overrides:Partial<AdaptiveCapability>={}):AdaptiveCapability=>({id,...scope,scenario:'sequential-retry',approvalDigest:'b'.repeat(64),collectorIds:['verified_db'],evidenceKinds:['durable-records','terminal','retry-pair','fault-observation'],estimated:{steps:1,costCents:0,timeoutMs:1000},permission:'approved',physicalLimit:physical,...overrides});
const input=(caps:AdaptiveCapability[],overrides:Partial<AdaptiveInput>={}):AdaptiveInput=>({scope,obligationKind:'duplicate_resource',predicateRaw:JSON.stringify({effect:scope.effectId,expectation:'count_at_most_one'}),capabilities:caps,requiredScenarios:['sequential-retry'],remaining:{steps:4,costCents:0,timeoutMs:4000},physicalLimit:{targetInteractions:8,processLaunches:4,collectorReads:8,wallMs:4000},maxEvidenceAgeMs:10000,...overrides});
const observation=(c:AdaptiveCapability,count:number|null,overrides:Partial<AdaptiveObservation>={}):AdaptiveObservation=>{
 const payload={table:'orders',collectorId:'verified_db',operation:scope.operation,correlationKey:'key-'+c.id,rows:Array.from({length:count??0},(_,i)=>({id:'r'+i}))};
 const now=Date.now();
 return {scope,capabilityId:c.id,scenario:c.scenario,approvalDigest:c.approvalDigest,executionScope:'scope-'+c.id,correlationKey:payload.correlationKey,observedAtMs:now,boundaryEstablished:true,collectorAvailable:count!==null,cleanupComplete:true,evidence:count===null?[]:[{id:'e-'+c.id,collector:'sqlite',authority:'primary-record',completeness:'full',scope:'scope-'+c.id,runId:'scope-'+c.id,sourceRevisionDigest:scope.revisionDigest,payloadDigest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),withdrawn:false,payload,recordedAt:new Date(now).toISOString(),effectId:scope.effectId}],actual:{targetInteractions:2,processLaunches:1,collectorReads:2,wallMs:100},informedKinds:['durable-records','terminal'],...overrides};
};
test('adaptive follow-up acquires missing evidence, stops before redundant capability, records costs',async()=>{
 const a=cap('a'),b=cap('b'),c=cap('c');const seen:string[]=[];
 const r=await runAdaptiveInvestigation(input([a,b,c]),async x=>{seen.push(x.id);return observation(x,x.id==='a'?null:1);});
 assert.equal(r.verdict,'supported');assert.deepEqual(seen,['a','b']);assert.equal(r.steps,2);assert.equal(r.actual.targetInteractions,4);assert.deepEqual(r.assessments.map(s=>s.verdict),['unresolved','supported']);assert.equal(r.assessments[1].hypotheses.inconsistent.includes('multiple scoped durable effects'),true);
});
test('multiple mandatory scenarios cannot be satisfied by one successful run',async()=>{
 const a=cap('a'),b=cap('b',{scenario:'delayed-processing'});const r=await runAdaptiveInvestigation(input([a,b],{requiredScenarios:['sequential-retry','delayed-processing']}),async c=>observation(c,c.id==='a'?1:null));
 assert.equal(r.verdict,'unresolved');assert.deepEqual(r.missingScenarios,['delayed-processing']);
});
test('admissible fresh existing contradiction stops without spending again',async()=>{
 const a=cap('a');let calls=0;
 const r=await runAdaptiveInvestigation(input([a],{initial:[observation(a,2)]}),async c=>{calls++;return observation(c,1)});
 assert.equal(r.verdict,'contradicted');assert.equal(calls,0);assert.equal(r.actual.processLaunches,0);assert.equal(r.assessments[0].reused,true);
});
test('stale, changed approval, tampered and withdrawn observations cannot establish support',async()=>{
 const a=cap('a');for(const mutate of [(o:AdaptiveObservation)=>({...o,observedAtMs:Date.now()-20000}),(o:AdaptiveObservation)=>({...o,approvalDigest:'c'.repeat(64)}),(o:AdaptiveObservation)=>({...o,evidence:[{...o.evidence[0],payloadDigest:'d'.repeat(64)}]}),(o:AdaptiveObservation)=>({...o,evidence:[{...o.evidence[0],withdrawn:true}]}),(o:AdaptiveObservation)=>({...o,evidence:[{...o.evidence[0],runId:'foreign'}]}),(o:AdaptiveObservation)=>({...o,evidence:[{...o.evidence[0],sourceRevisionDigest:'e'.repeat(64)}]})]){
   const r=await runAdaptiveInvestigation(input([a],{initial:[mutate(observation(a,1))]}),async c=>observation(c,null));assert.equal(r.verdict,'unresolved');
 }
});
test('unaffordable and pending approval never execute; foreign scope cannot produce support',async()=>{
 const a=cap('a');let calls=0;const exec=async(c:AdaptiveCapability)=>{calls++;return observation(c,1)};
 for(const i of [input([a],{physicalLimit:{...physical,targetInteractions:1}}),input([cap('pending',{permission:'needs-approval'})]),input([cap('foreign',{revisionDigest:'c'.repeat(64)})])]){
   const r=await runAdaptiveInvestigation(i,exec);assert.equal(r.verdict,'unresolved');
 }
 assert.equal(calls,0);
});
test('unknown execution cost prevents further spending',async()=>{
 const a=cap('a'),b=cap('b');let calls=0;
 const r=await runAdaptiveInvestigation(input([a,b]),async()=>{calls++;throw Error('failure')});
 assert.equal(r.verdict,'unresolved');assert.equal(calls,1);assert.match(r.stopReason,/costs are unknown/);
});
