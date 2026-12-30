import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeDownstreamExperiment,reviewedFixtureCapability,approvalDigest} from '../scripts/approved-downstream-experiment.mjs';
import {assessDownstream} from '../scripts/verify-downstream-experiments.mjs';
for(const scenario of ['delayed-processing','partial-failure','worker-restart','repeated-webhook','database-rollback']){
 test('actual app-specific boundary and controls: '+scenario,{timeout:30000},async()=>{
  for(const [seeded,withheld,expected] of [[false,false,'supported'],[true,false,'contradicted'],[false,true,'unresolved']]){
   const c=reviewedFixtureCapability(scenario,{seeded,withheld});
   const r=await executeDownstreamExperiment(c,approvalDigest(c));
   assert.equal(r.boundaryEstablished,true,r.reason);assert.equal(r.cleanupComplete,true);
   const v=assessDownstream(r);assert.equal(v.verdict,expected,r.reason);
   assert.equal(v.countedRows,withheld?null:seeded?2:1);
   assert.ok(r.actual.processLaunches>=1&&r.actual.collectorReads>=2&&r.actual.wallMs>0);
  }
 });
}
test('unapproved or unaffordable fixture capability refuses before target launch',async()=>{
 const c=reviewedFixtureCapability('worker-restart');
 for(const [cap,digest] of [[c,'a'.repeat(64)],[{...c,permission:'forbidden'},approvalDigest({...c,permission:'forbidden'})],[{...c,budget:{...c.budget,launches:1}},approvalDigest({...c,budget:{...c.budget,launches:1}})]]){
  const result=await executeDownstreamExperiment(cap,digest);assert.equal(result.status,'unavailable');assert.equal(result.actual.processLaunches,0);
 }
});
