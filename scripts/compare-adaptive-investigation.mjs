// Local scenario-specific, independently measured strategy comparison.
import {runAdaptiveInvestigation} from '../src/platform/adaptive-investigation.ts';
import {reviewedFixtureCapability,executeDownstreamExperiment,approvalDigest} from './approved-downstream-experiment.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const modes=['delayed-processing','partial-failure','worker-restart','repeated-webhook'];
const kinds=scenario=>['durable-records','terminal','fault-observation',...(scenario==='repeated-webhook'?['retry-pair']:[]),...(scenario==='worker-restart'?['restart-checkpoint']:[])];
const configs=new Map(),descriptors=[];
function build(id,scenario,seeded=false,withheld=false){
 const cfg=reviewedFixtureCapability(scenario,{seeded,withheld});
 const min={'delayed-processing':[2,2,3],'partial-failure':[3,3,3],'worker-restart':[3,3,20],'repeated-webhook':[2,1,2]}[scenario];
 cfg.budget={wallMs:8000,interactions:min[0],launches:min[1],collectorReads:min[2]};
 const available={targetInteractions:cfg.budget.interactions,processLaunches:cfg.budget.launches,collectorReads:cfg.budget.collectorReads,wallMs:cfg.budget.wallMs};
 // Declared limits are hard caps. Expected costs are heuristic estimates not
 // measurements; choose a stable estimate before each compared execution.
 const expectedMs={'delayed-processing':600,'partial-failure':900,'worker-restart':1000,'repeated-webhook':300}[scenario];
 const c={id,...cfg.scope,scenario,collectorIds:['fixture-readonly-sqlite'],evidenceKinds:kinds(scenario),estimated:{steps:1,costCents:0,timeoutMs:expectedMs},permission:'approved',approvalDigest:approvalDigest(cfg),physicalLimit:available};
 configs.set(id,cfg);return c;
}
function obs(result,c){
 const scope='experiment:'+result.key, payload={correlationKey:result.key,operation:result.scope.operation,table:result.scope.effectId,collectorId:'fixture-readonly-sqlite',rows:(result.rows??[]).map(id=>({id}))};
 const evidence=result.status==='collected'&&result.boundaryEstablished&&Array.isArray(result.rows)?[{id:randomUUID(),collector:'sqlite',authority:'primary-record',completeness:'full',scope,payloadDigest:hash(payload),withdrawn:false,effectId:c.effectId,recordedAt:new Date().toISOString(),payload}]:[];
 return {capabilityId:c.id,scenario:c.scenario,scope:result.scope,approvalDigest:c.approvalDigest,executionScope:scope,correlationKey:result.key,observedAtMs:Date.now(),boundaryEstablished:result.boundaryEstablished,collectorAvailable:result.status==='collected',cleanupComplete:result.cleanupComplete,evidence,actual:result.actual,informedKinds:c.evidenceKinds};
}
export async function runComparativeDemo(){
 const runs=[];
 for(const fixture of ['seeded-regression','positive-with-missing-readback']){
  configs.clear();descriptors.length=0;
  // Fixed order deliberately equals the declared order, not one shuffled after
  // observing results. The seeded regression is webhook retry only; other
  // modes exercise a safe branch in this synthetic fixture.
  descriptors.push(build('01-delay','delayed-processing',false,fixture==='positive-with-missing-readback'));
  descriptors.push(build('02-partial','partial-failure'));
  descriptors.push(build('03-restart','worker-restart'));
  descriptors.push(build('04-webhook','repeated-webhook',fixture==='seeded-regression'));
  if(fixture==='positive-with-missing-readback')descriptors.push(build('05-delay-followup','delayed-processing'));
  for(const strategy of ['adaptive','fixed','exhaustive','low-cost']){
   const records=[];
   const input={scope:{effectId:descriptors[0].effectId,operation:descriptors[0].operation,revisionDigest:descriptors[0].revisionDigest},obligationKind:'duplicate_resource',predicateRaw:JSON.stringify({effect:'scoped-delivery',expectation:'count_at_most_one'}),capabilities:descriptors,requiredScenarios:modes,remaining:{steps:6,costCents:0,timeoutMs:48000},physicalLimit:{targetInteractions:30,processLaunches:24,collectorReads:120,wallMs:48000},strategy,maxEvidenceAgeMs:60000};
   const outcome=await runAdaptiveInvestigation(input,async c=>{const cfg=configs.get(c.id),result=await executeDownstreamExperiment(cfg,c.approvalDigest);records.push({id:c.id,result});return obs(result,c);});
   runs.push({fixture,strategy,outcome,actualExecutions:records});
  }
 }
 return {schemaVersion:1,scope:'prepared synthetic application-specific comparison, one measured run per condition; no broad performance claim',runs};
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
 const result=await runComparativeDemo();if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(result,null,2)+'\n');
 for(const r of result.runs)console.log(r.fixture,r.strategy,r.outcome.verdict,r.outcome.steps,JSON.stringify(r.outcome.actual),r.outcome.stopReason);
 if(result.runs.some(r=>r.outcome.verdict!==(r.fixture==='seeded-regression'?'contradicted':'supported')))process.exitCode=1;
}
