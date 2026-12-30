import {executeDownstreamExperiment,reviewedFixtureCapability,approvalDigest} from './approved-downstream-experiment.mjs';
import {evaluateObligation} from '../src/platform/obligations.ts';
import {createHash,randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function assessDownstream(result){
 const scope=result.scope,execution='synthetic:'+result.key;
 const payload={correlationKey:result.key,operation:scope.operation,table:scope.effectId,collectorId:'synthetic_sqlite',rows:(result.rows??[]).map(id=>({id}))};
 const evidence=result.status==='collected'&&result.boundaryEstablished&&result.cleanupComplete&&Array.isArray(result.rows)?[{id:randomUUID(),collector:'sqlite',authority:'primary-record',completeness:'full',scope:execution,recordedAt:new Date().toISOString(),payloadDigest:hash(payload),withdrawn:false,effectId:scope.effectId,payload}]:[];
 return evaluateObligation(JSON.stringify({effect:scope.effectId,expectation:'count_at_most_one'}),evidence,{operation:scope.operation,effectId:scope.effectId,correlationScope:execution,correlationKey:result.key,expectedRevisionDigest:scope.revisionDigest,actualRevisionDigest:scope.revisionDigest,triggerEstablished:result.boundaryEstablished});
}
async function main(){
 const cases=[];
 for(const scenario of ['delayed-processing','partial-failure','worker-restart','repeated-webhook','database-rollback']){
  for(const variant of ['positive','seeded-negative','withheld']){
   const cap=reviewedFixtureCapability(scenario,{seeded:variant==='seeded-negative',withheld:variant==='withheld'});
   const result=await executeDownstreamExperiment(cap,approvalDigest(cap)),verdict=assessDownstream(result);
   const expected=variant==='positive'?'supported':variant==='seeded-negative'?'contradicted':'unresolved';
   cases.push({scenario,variant,expected,result,verdict,matched:verdict.verdict===expected&&result.boundaryEstablished&&result.cleanupComplete});
   console.log(scenario,variant,result.status,verdict.verdict,verdict.countedRows,result.actual);
  }
 }
 const summary={schemaVersion:1,scope:'trusted-local synthetic app-specific capability verification; no arbitrary target or hosted claim',cases,passed:cases.filter(c=>c.matched).length,total:cases.length};
 if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(summary,null,2)+'\n');
 if(summary.passed!==summary.total)process.exitCode=1;
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1])await main();
