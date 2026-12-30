import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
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
   if(withheld){assert.deepEqual(r.evidence,[]);}else{
    const [e]=r.evidence;assert.equal(e.runId,r.runId);assert.equal(e.sourceRevisionDigest,c.scope.revisionDigest);
    assert.equal(e.payloadDigest,createHash('sha256').update(e.rawPayload).digest('hex'));
    assert.deepEqual(e.payload.rows.map(row=>row.id),r.rows);
    for(const invalid of [{...e,runId:'other-run'},{...e,sourceRevisionDigest:'0'.repeat(64)},{...e,payload:{...e.payload,rows:[]}}]){
     assert.equal(assessDownstream({...r,evidence:[invalid]}).verdict,'unresolved');
    }
   }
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
