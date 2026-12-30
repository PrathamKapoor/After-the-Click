/** Build 51: deterministic adaptive controller over reviewed capabilities and
 * independently collected evidence. This module is NOT an execution or approval
 * endpoint; the trusted caller supplies an executor and current evidence bindings.
 * It delegates verdicts to evaluateObligation and never promotes a hypothesis. */
import {createHash} from 'node:crypto';
import {evaluateObligation,type EvidenceRecordView,type Evaluation,type ObligationKind,type Verdict} from './obligations.ts';
import {recommendExperiment,EXPERIMENT_SCENARIOS,type ExactExperimentScope,type ExperimentCapability,type ExperimentScenario,type PlannerDecision,type PlannerEvidenceKind,type ExperimentBudget} from './experiment-planner.ts';
export type PhysicalCost = {targetInteractions:number;processLaunches:number;collectorReads:number;wallMs:number};
export type AdaptiveCapability = ExperimentCapability & {approvalDigest:string;physicalLimit:PhysicalCost};
export type AdaptiveStrategy='adaptive'|'fixed'|'exhaustive'|'low-cost';
export interface AdaptiveObservation {
 capabilityId:string;scenario:ExperimentScenario;scope:ExactExperimentScope;approvalDigest:string;
 executionScope:string;correlationKey:string;observedAtMs:number;
 boundaryEstablished:boolean;collectorAvailable:boolean;cleanupComplete:boolean;
 evidence:EvidenceRecordView[];actual:PhysicalCost;
 /** Only trusted collector/verifier metadata; do not pass target text here. */
 informedKinds:PlannerEvidenceKind[];conflictingCollectorIds?:string[];
}
export interface AdaptiveInput {
 scope:ExactExperimentScope;obligationKind:ObligationKind;predicateRaw:string;
 capabilities:readonly AdaptiveCapability[];requiredScenarios:readonly ExperimentScenario[];
 remaining:ExperimentBudget;physicalLimit:PhysicalCost;
 strategy?:AdaptiveStrategy;maxEvidenceAgeMs:number;initial?:readonly AdaptiveObservation[];
}
export interface AdaptiveAssessment {scenario:ExperimentScenario;capabilityId:string;verdict:Verdict;reason:string;countedRows:number|null;usedEvidence:string[];hypotheses:{open:string[];inconsistent:string[]};informationAcquired:PlannerEvidenceKind[];reused:boolean}
export interface AdaptiveDecision {selection:PlannerDecision;actual?:PhysicalCost;assessment?:AdaptiveAssessment;remaining?:PhysicalCost}
export interface AdaptiveResult {schemaVersion:1;verdict:Verdict;stopReason:string;decisions:AdaptiveDecision[];assessments:AdaptiveAssessment[];actual:PhysicalCost;remaining:PhysicalCost;steps:number;requiredScenarios:readonly ExperimentScenario[];missingScenarios:ExperimentScenario[];limitations:string[]}
const keys=['targetInteractions','processLaunches','collectorReads','wallMs'] as const;
const zero=():PhysicalCost=>({targetInteractions:0,processLaunches:0,collectorReads:0,wallMs:0});
const add=(a:PhysicalCost,b:PhysicalCost):PhysicalCost=>({targetInteractions:a.targetInteractions+b.targetInteractions,processLaunches:a.processLaunches+b.processLaunches,collectorReads:a.collectorReads+b.collectorReads,wallMs:a.wallMs+b.wallMs});
const subtract=(a:PhysicalCost,b:PhysicalCost):PhysicalCost=>({targetInteractions:Math.max(0,a.targetInteractions-b.targetInteractions),processLaunches:Math.max(0,a.processLaunches-b.processLaunches),collectorReads:Math.max(0,a.collectorReads-b.collectorReads),wallMs:Math.max(0,a.wallMs-b.wallMs)});
const validCost=(x:PhysicalCost)=>!!x&&keys.every(k=>Number.isFinite(x[k])&&x[k]>=0&&(k==='wallMs'||Number.isSafeInteger(x[k])));
const fits=(a:PhysicalCost,b:PhysicalCost)=>keys.every(k=>a[k]<=b[k]);
const scopeMatches=(a:ExactExperimentScope,b:ExactExperimentScope)=>!!a&&a.effectId===b.effectId&&a.operation===b.operation&&a.revisionDigest===b.revisionDigest;
const SHA=/^[a-f0-9]{64}$/;
function digestMatches(e:EvidenceRecordView){try{return !!e&&!!e.payload&&typeof e.payload==='object'&&!Array.isArray(e.payload)&&SHA.test(e.payloadDigest)&&createHash('sha256').update(JSON.stringify(e.payload)).digest('hex')===e.payloadDigest;}catch{return false;}}
const HYPOTHESES=['no scoped durable effect','one scoped durable effect','multiple scoped durable effects','observation incomplete or conflicting'];
function hypotheses(evaluation:Evaluation){
 const n=evaluation.countedRows;
 if(evaluation.verdict==='unresolved'||evaluation.verdict==='not_applicable'||n===null)return {open:[...HYPOTHESES],inconsistent:[]};
 const label=n===0?HYPOTHESES[0]:n===1?HYPOTHESES[1]:HYPOTHESES[2];
 // A verified count only discriminates count alternatives. It is not a causal
 // diagnosis, and ancillary observation channels can still be incomplete.
 return {open:[label,HYPOTHESES[3]],inconsistent:HYPOTHESES.slice(0,3).filter(x=>x!==label)};
}
export async function runAdaptiveInvestigation(input:AdaptiveInput,execute:(capability:AdaptiveCapability)=>Promise<AdaptiveObservation>):Promise<AdaptiveResult>{
 const decisions:AdaptiveDecision[]=[],assessments:AdaptiveAssessment[]=[],limitations:string[]=[];
 const attempted=new Set<string>(),conflictCollectors=new Set<string>();
 let actual=zero(),remaining={...input.physicalLimit},steps=0;
 const budget={...input.remaining};
 const required=[...new Set(input.requiredScenarios)];
 const missing=()=>required.filter(s=>!assessments.some(a=>a.scenario===s&&(a.verdict==='supported'||a.verdict==='not_applicable')));
 const result=(verdict:Verdict,stopReason:string):AdaptiveResult=>({schemaVersion:1,verdict,stopReason,decisions,assessments,actual,remaining,steps,requiredScenarios:required,missingScenarios:missing(),limitations});
 if(!required.length||required.some(s=>!EXPERIMENT_SCENARIOS.includes(s))||!validCost(input.physicalLimit)||!Number.isSafeInteger(input.maxEvidenceAgeMs)||input.maxEvidenceAgeMs<0||
    !['adaptive','fixed','exhaustive','low-cost'].includes(input.strategy??'adaptive')||!input.capabilities.every(c=>SHA.test(c.approvalDigest)&&validCost(c.physicalLimit)))
   return result('unresolved','Invalid reviewed scope, physical limits, evidence validity window or capability registry.');
 const capById=new Map(input.capabilities.map(c=>[c.id,c]));
 if(capById.size!==input.capabilities.length)return result('unresolved','Ambiguous capability identity.');
 const strategy=input.strategy??'adaptive';
 function accept(obs:AdaptiveObservation,cap:AdaptiveCapability,reused:boolean):AdaptiveAssessment|null {
   const age=Date.now()-obs.observedAtMs;
   if(!scopeMatches(obs.scope,input.scope)||obs.capabilityId!==cap.id||obs.scenario!==cap.scenario||obs.approvalDigest!==cap.approvalDigest||cap.permission!=='approved'||!required.includes(obs.scenario)||
      !Number.isFinite(age)||age<0||age>input.maxEvidenceAgeMs||!obs.executionScope||!obs.correlationKey||!Array.isArray(obs.evidence)||!validCost(obs.actual)||!Array.isArray(obs.informedKinds)){
     limitations.push('Rejected stale, foreign, malformed or unapproved evidence for '+cap.id);return null;
   }
   const admitted=obs.boundaryEstablished&&obs.cleanupComplete&&obs.collectorAvailable?obs.evidence.filter(e=>digestMatches(e)&&!e.withdrawn&&e.effectId===input.scope.effectId&&e.scope===obs.executionScope&&e.runId===obs.executionScope&&e.sourceRevisionDigest===obs.scope.revisionDigest&&Number.isFinite(Date.parse(e.recordedAt))&&Date.parse(e.recordedAt)<=obs.observedAtMs&&Date.now()-Date.parse(e.recordedAt)<=input.maxEvidenceAgeMs&&e.payload.correlationKey===obs.correlationKey&&e.payload.operation===input.scope.operation&&typeof e.payload.collectorId==='string'&&cap.collectorIds.includes(e.payload.collectorId)): [];
   if(obs.conflictingCollectorIds?.length){for(const id of obs.conflictingCollectorIds)if(cap.collectorIds.includes(id))conflictCollectors.add(id);}
   const evaluation=evaluateObligation(input.predicateRaw,admitted,{correlationKey:obs.correlationKey,operation:input.scope.operation,obligationKind:input.obligationKind,correlationScope:obs.executionScope,effectId:input.scope.effectId,expectedRevisionDigest:input.scope.revisionDigest,actualRevisionDigest:obs.scope.revisionDigest});
   const informationAcquired=evaluation.usedEvidence.length&&obs.boundaryEstablished?[...new Set(obs.informedKinds.filter(k=>cap.evidenceKinds.includes(k)))]:[];
   const assessment={scenario:obs.scenario,capabilityId:cap.id,verdict:evaluation.verdict,reason:evaluation.reason,countedRows:evaluation.countedRows,usedEvidence:evaluation.usedEvidence,hypotheses:hypotheses(evaluation),informationAcquired,reused};
   assessments.push(assessment);return assessment;
 }
 for(const obs of input.initial??[]){const cap=capById.get(obs.capabilityId);if(cap&&accept(obs,cap,true))attempted.add(cap.id);}
 const hasContradiction=()=>assessments.some(a=>a.verdict==='contradicted');
 function stopIfDecisive(){
  if(hasContradiction())return result('contradicted','Admissible evidence contradicts the reviewed obligation; no redundant experiment required.');
  if(!missing().length)return result(assessments.some(a=>a.verdict==='supported')?'supported':'not_applicable','Every required scenario has an admissible supported or non-applicable assessment.');
  return null;
 }
 if(strategy!=='exhaustive'){const done=stopIfDecisive();if(done)return done;}
 while(true){
   if(budget.steps<=0||budget.timeoutMs<=0||remaining.wallMs<=0){return hasContradiction()?result('contradicted','Budget exhausted; prior contradiction retained.'):result('unresolved','Approved budget exhausted before required evidence was complete.');}
   const desired=strategy==='exhaustive'?required:missing();
   const available=input.capabilities.filter(c=>fits(c.physicalLimit,remaining)&&!attempted.has(c.id)&&desired.includes(c.scenario));
   const observedKinds=[...new Set(assessments.filter(a=>a.verdict!=='unresolved'&&desired.includes(a.scenario)).flatMap(a=>a.informationAcquired))];
   // Every run has a fresh correlation; verified counts never merge across runs.
   // Missing primary evidence and disputed collectors inform the next eligible
   // choice, but no previous terminal witness is lent to another execution.
   const missingEvidence:PlannerEvidenceKind[]=assessments.some(a=>a.verdict==='unresolved'&&desired.includes(a.scenario))?['durable-records']:[];
   const plan=(caps:readonly AdaptiveCapability[])=>recommendExperiment({scope:input.scope,obligationKind:input.obligationKind,capabilities:caps,remaining:budget,desiredScenarios:desired,alreadyObserved:observedKinds,missingEvidence,conflictingCollectorIds:[...conflictCollectors],attemptedCapabilityIds:[...attempted]});
   let selection:PlannerDecision;
   if(strategy==='adaptive')selection=plan(available);
   else{
    const ordered=strategy==='low-cost'?[...available].sort((a,b)=>a.estimated.costCents-b.estimated.costCents||a.estimated.steps-b.estimated.steps||a.estimated.timeoutMs-b.estimated.timeoutMs||a.id.localeCompare(b.id)):available;
    selection=ordered.map(c=>plan([c])).find(s=>s.status==='selected')??plan(available);
   }
   if(selection.status!=='selected'){
    decisions.push({selection,remaining:{...remaining}});
    if(hasContradiction())return result('contradicted','No further eligible execution; prior contradiction retained.');
    if(!missing().length)return result(assessments.some(a=>a.verdict==='supported')?'supported':'not_applicable','All required scenarios assessed; no further eligible execution.');
    return result('unresolved',selection.status==='approval-required'?'New exact capability approval is required; target was not executed.':available.length?'No eligible capability satisfies missing evidence, scope, approval or cost.':'No unattempted capability fits remaining physical budget and required scenarios.');
   }
   const cap=capById.get(selection.recommendation.capabilityId)!;
   attempted.add(cap.id);steps++;budget.steps-=cap.estimated.steps;budget.costCents-=cap.estimated.costCents;
   let observation:AdaptiveObservation;
   try{observation=await execute(cap);}
   catch{limitations.push('Executor failed without trustworthy physical accounting for '+cap.id);decisions.push({selection,remaining:{...remaining}});return hasContradiction()?result('contradicted','Execution failure; earlier contradiction retained.'):result('unresolved','Executor failed; further spending refused because actual physical costs are unknown.');}
   if(!validCost(observation.actual)){limitations.push('Executor omitted valid physical measurements');return hasContradiction()?result('contradicted','Invalid cost measurement; prior contradiction retained.'):result('unresolved','Actual cost unknown; further execution refused.');}
   actual=add(actual,observation.actual);remaining=subtract(input.physicalLimit,actual);budget.timeoutMs=Math.max(0,budget.timeoutMs-Math.ceil(observation.actual.wallMs));
   const assessment=accept(observation,cap,false);
   decisions.push({selection,actual:observation.actual,...(assessment?{assessment}:{}),remaining:{...remaining}});
   if(!fits(observation.actual,cap.physicalLimit)||!fits(actual,input.physicalLimit)){
    limitations.push('Observed physical cost exceeded reviewed limit; no further execution.');return hasContradiction()?result('contradicted','Physical limit exceeded; prior contradiction retained.'):result('unresolved','Physical limit exceeded; no further execution or positive verdict.');
   }
   if(strategy!=='exhaustive'){const done=stopIfDecisive();if(done)return done;}
 }
}
