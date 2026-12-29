import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createJudgeRequest, judgeDefaults, judgeDigest, validateJudgeRequest } from '../src/judge-contract.ts';
import { validateJudgeResponse } from '../src/judge-response.ts';
import { executeJudgeRequest, judgeContext } from '../src/judge-stateless.ts';

const context=judgeContext();
const request=await createJudgeRequest({...judgeDefaults,repeats:3},context,crypto.randomUUID(),2);

test('public request binds every immutable scope field',async()=>{
  assert.deepEqual(await validateJudgeRequest(request,context),request);
  for(const key of Object.keys(request) as (keyof typeof request)[]){
    const clone:Partial<typeof request>=structuredClone(request);
    delete clone[key];
    await assert.rejects(validateJudgeRequest(clone,context));
  }
  for(const key of Object.keys(request.parameters) as (keyof typeof request.parameters)[]){
    const clone=structuredClone(request);
    Reflect.deleteProperty(clone.parameters,key);
    await assert.rejects(validateJudgeRequest(clone,context));
  }
  const mutations=[
    (r:typeof request)=>{r.review.clauses[0].value=2;},
    (r:typeof request)=>{r.review.clauses.reverse();},
    (r:typeof request)=>{r.provenance.sourceRevision='a'.repeat(40);},
    (r:typeof request)=>{r.releases[1].configDigest='a'.repeat(64);},
    (r:typeof request)=>{r.parameters.effects=['booking','booking'];},
    (r:typeof request)=>{r.parameters.repeats=4;},
    (r:typeof request)=>{r.parameters.workflow='other' as 'workshop';},
    (r:typeof request)=>{r.schedules.push('closed');},
    (r:typeof request)=>{Object.assign(r.parameters,{extra:1});}
  ];
  for(const mutate of mutations){
    const clone=structuredClone(request);
    mutate(clone);
    const {requestDigest:_,...base}=clone;
    clone.requestDigest=await judgeDigest(base);
    await assert.rejects(validateJudgeRequest(clone,context));
  }
});

type Response = Awaited<ReturnType<typeof executeJudgeRequest>>;
async function rehash(response:Response){
  const {receiptDigest:_,receiptDigestAlgorithm:__,...body}=response.evidence;
  response.evidence.receiptDigest=await judgeDigest({...response,evidence:body});
}

test('comparison rejects inconsistent findings and extra or substituted evidence even with a valid recomputed unkeyed digest',async()=>{
  const result=await executeJudgeRequest(request);
  await validateJudgeResponse(result,request,context);
  for(const [label,mutate] of Object.entries<Record<string,(r:Response)=>void>[string]>({
    'request generation':r=>{r.request.generation++;},
    'request identity':r=>{r.request.requestId=crypto.randomUUID();},
    'scope digest':r=>{r.request.requestDigest='f'.repeat(64);},
    'guide revision':r=>{r.guide.revision++;},
    'stale source':r=>{r.provenance.sourceRevision='a'.repeat(40);},
    'swapped releases':r=>{r.releases.reverse();},
    'swapped repetitions':r=>{r.releases[1].result.runs.reverse();},
    'duplicate identity':r=>{r.releases[1].result.runs[1]=r.releases[1].result.runs[0];},
    'duplicate coordinate':r=>{r.releases[1].result.runs[1].repetition=1;},
    'missing run':r=>{r.releases[1].result.runs.pop();},
    'extra run':r=>{r.releases[1].result.runs.push(r.releases[1].result.runs[0]);},
    'other schedule':r=>{r.releases[1].result.runs[1].schedule='closed';},
    'missing terminal state':r=>{r.releases[1].result.runs[0].terminal=false;},
    'unbound attempt':r=>{r.releases[1].result.runs[0].trace[0].attemptId='unbound';},
    'false summary':r=>{r.releases[1].counts!.job=1;},
    'false clause count':r=>{r.releases[1].result.clauses[0].tested=2;},
    'false witness':r=>{r.releases[1].result.clauses[1].recordWitnesses[0].records=['missing'];},
    'missing clause':r=>{r.releases[1].result.clauses.pop();},
    'extra clause':r=>{r.releases[1].result.clauses.push(r.releases[1].result.clauses[0]);},
    'contradictory finding':r=>{r.comparison.finding='No alert';},
    'extra transition':r=>{r.comparison.transitions.push(r.comparison.transitions[0]);},
    'unknown result field':r=>{Object.assign(r,{extra:true});}
  })){
    const invalid=structuredClone(result);
    mutate(invalid);
    await rehash(invalid);
    await assert.rejects(validateJudgeResponse(invalid,request,context),/Comparison validation failed/,label);
  }
  const changed=structuredClone(result);
  changed.evidence.receiptDigest='0'.repeat(64);
  await assert.rejects(validateJudgeResponse(changed,request,context),/receipt digest/);
});

test('valid withheld evidence is unresolved and rejects durable leakage',async()=>{
  const withheld=await createJudgeRequest({...judgeDefaults,withhold:true},context,crypto.randomUUID(),3);
  const result=await executeJudgeRequest(withheld);
  await validateJudgeResponse(result,withheld,context);
  assert.equal(result.comparison.finding,'Unresolved comparison');
  result.releases[1].result.runs[0].trace[2].record=crypto.randomUUID();
  await rehash(result);
  await assert.rejects(validateJudgeResponse(result,withheld,context));
});

test('excluded clauses never excuse corrupt evidence returned in a subset snapshot',async()=>{
  const subset=await createJudgeRequest({...judgeDefaults,effects:['booking']},context,crypto.randomUUID(),4);
  for(const mutate of [
    (r:Response)=>{delete r.releases[1].result.runs[0].trace.find(event=>event.component==='job'&&event.operation==='Committed')!.record;},
    (r:Response)=>{r.releases[1].result.runs[0].ledgerReads.find(read=>read.effect==='job')!.recordIds=['not-in-ledger'];}
  ]){
    const result=await executeJudgeRequest(subset);
    mutate(result);
    await rehash(result);
    await assert.rejects(validateJudgeResponse(result,subset,context),/complete recorded evidence/);
  }
});
