import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {makePortableApproval,approvalDigest,runPortableExperiment,schedules,variants} from './portable-failure-adapters.mjs';
const defaultFile=`atc-portable-failures-${Date.now()}-${Math.random().toString(36).slice(2,10)}.json`;
const file=process.argv[2]??defaultFile;
assert.ok(file,'Pass a fresh output file (a fresh dated output is allocated when omitted)');
const cases=[],start=new Date().toISOString(),failed=[];
for(const app of ['reservation','documents'])for(const [i,schedule] of schedules.entries())for(const variant of variants){
 const cap=makePortableApproval(app,schedule,variant,57+i);
 try{
  const r=await runPortableExperiment(cap,approvalDigest(cap));
  const expected=variant==='healthy'?'supported':variant==='seeded-defect'?'contradicted':'unresolved';
  assert.equal(r.verdict,expected);if(variant==='insufficient'){assert.equal(r.evidence.length,0);assert.ok(!r.reads.some(x=>x.phase==='terminal'));}
  cases.push({...r,expected});console.log(app,schedule,variant,r.verdict,r.elapsedMs+'ms');
 }catch(e){failed.push({app,schedule,variant,error:String(e.message)});console.error(app,schedule,variant,e.stack);}
}
writeFileSync(file,JSON.stringify({schema:'atc.portable-matrix.v1',start,end:new Date().toISOString(),cases,failed,total:cases.length+failed.length},null,2)+'\n',{flag:'wx'});
if(failed.length)process.exitCode=1;
