import type { Claim } from './contracts.ts';
import type { RunEvidence } from './fixture.ts';
import { compareObligations, evaluateManaged, refuted, supported, unresolved } from './evaluate-managed.ts';
import { judgeAssert, judgeDigest, judgeObject, judgeSchedules, judgeEffects, sameJudgeValue } from './judge-contract.ts';
import type { JudgeContext, JudgeRequest } from './judge-contract.ts';

const hex = /^[a-f0-9]{64}$/;
const id = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const evidenceSemantics = 'execution-time only; exported snapshot is not a signed or currently re-verifiable ledger';
const firstHttp = {status:504,screen:'Request timed out | Try Again'};
const retryHttp = {status:200,screen:'Request processed'};
const publicEvents = [
  [1,'portal','Action selected'], [1,'endpoint','Request accepted'], [1,'handler','Intent validated'],
  [1,'portal','HTTP 504 · Request timed out'],
  [2,'portal','Retry selected'], [2,'endpoint','Request accepted'], [2,'handler','Intent validated'],
  [2,'portal','HTTP 200 · Request processed']
];
const privateOperations = ['Attempt committed','Attempt stopped before writes','Barrier paused before writes',
  'Barrier resumed after retry','Committed','Reused durable record'];

function source(value:unknown) {
  const ref=judgeObject(value,'file symbol start end digest classification');
  judgeAssert(typeof ref.file==='string' && typeof ref.symbol==='string' &&
    typeof ref.digest==='string' && hex.test(ref.digest) && ['VERIFIED','INFERRED'].includes(ref.classification as string) &&
    typeof ref.start==='number' && typeof ref.end==='number' && Number.isSafeInteger(ref.start) &&
    Number.isSafeInteger(ref.end) && ref.start>0 && ref.end>=ref.start,'source reference');
}

function checkRun(value:unknown, expected:JudgeRequest, side:number, index:number, seen:Set<string>, inputKey:string):RunEvidence {
  const run=judgeObject(value,'id workflow revision configDigest schedule terminal repetition inputKey screen delivery counts records trace readEffects cutoff ledgerReads');
  const release=expected.releases[side];
  const {schedule,withhold}=expected.parameters;
  judgeAssert(typeof run.id==='string' && id.test(run.id) && !seen.has(run.id),'run identity');
  seen.add(run.id);
  judgeAssert(run.repetition===index+1 && run.schedule===schedule && run.workflow===expected.application && run.inputKey===inputKey,'run coordinates');
  judgeAssert(run.revision===release.revision && run.configDigest===release.configDigest,'run release provenance');
  judgeAssert(run.terminal===true && run.screen===retryHttp.screen && run.delivery==='Unknown' && Number.isSafeInteger(run.cutoff),'run terminal state');
  judgeAssert(Array.isArray(run.records) && Array.isArray(run.ledgerReads) && Array.isArray(run.trace),'run evidence');
  const publicTrace:unknown[]=[];
  for (const [eventIndex,item] of run.trace.entries()) {
    const event=judgeObject(item,'schemaVersion run workflow revision configDigest logical id sequence parent attempt attemptId component operation at observedAt',withhold?'':'record sources');
    const seq=eventIndex+1;
    const triple=[event.attempt,event.component,event.operation];
    judgeAssert(event.schemaVersion===1 && event.run===run.id && event.logical===run.id && event.workflow===run.workflow &&
      event.revision===run.revision && event.configDigest===run.configDigest && [1,2].includes(event.attempt as number) &&
      event.attemptId===run.id+':'+event.attempt && event.sequence===seq && event.id===`event-${seq}` &&
      event.parent===(seq===1?null:`event-${seq-1}`) && typeof event.at==='number' && typeof event.observedAt==='number' &&
      Number.isSafeInteger(event.at) && Number.isSafeInteger(event.observedAt) &&
      event.at<=event.observedAt && event.observedAt<=(run.cutoff as number),'trace coordinates');
    if (publicEvents.some(expectedEvent=>sameJudgeValue(expectedEvent,triple))) {
      judgeAssert(event.record===undefined,'HTTP trace record');
      publicTrace.push(triple);
    } else {
      judgeAssert(!withhold && privateOperations.includes(event.operation as string),'trace visibility');
    }
    if (event.sources!==undefined) {
      judgeAssert(Array.isArray(event.sources),'trace source references');
      event.sources.forEach(source);
    }
  }
  judgeAssert(sameJudgeValue(publicTrace,publicEvents),'HTTP attempt chronology');
  if (withhold) {
    judgeAssert(sameJudgeValue(run.counts,{}) && [run.records,run.ledgerReads,run.readEffects].every(items=>sameJudgeValue(items,[])) &&
      run.cutoff===run.trace.at(-1)?.observedAt,'withheld evidence');
  } else {
    judgeAssert(sameJudgeValue(run.readEffects,judgeEffects) && run.ledgerReads.length===judgeEffects.length,'readback effects');
    const counts:Record<string,number>={booking:0,job:0};
    for (const item of run.records) {
      const record=judgeObject(item,'id effect attempt');
      judgeAssert(typeof record.id==='string' && id.test(record.id) && !seen.has(record.id) &&
        judgeEffects.some(effect=>effect===record.effect) && [1,2].includes(record.attempt as number),'record identity');
      seen.add(record.id);
      counts[record.effect as string]++;
    }
    judgeAssert(sameJudgeValue(run.counts,counts),'counts and record agreement');
    for (const [readIndex,item] of run.ledgerReads.entries()) {
      const read=judgeObject(item,'effect authority observedAt count complete revision configDigest','recordIds source');
      const effect=judgeEffects[readIndex];
      judgeAssert(read.effect===effect && read.authority==='sqlite-ledger' && read.count===counts[effect] &&
        read.complete===true && read.revision===run.revision && read.configDigest===run.configDigest &&
        read.observedAt===run.cutoff,'trusted readback scope');
      if (read.source!==undefined) source(read.source);
    }
  }
  return value as RunEvidence;
}

function withheldResult(claim:Claim, release:JudgeRequest['releases'][number], runs:RunEvidence[]) {
  const required=runs.length;
  return {
    build:release.build, revision:release.revision, configDigest:release.configDigest, status:unresolved,
    applicability:'applicable',
    clauses:claim.clauses.map(clause=>({...clause,status:unresolved,applicability:'applicable' as const,
      coverage:{applicable:required,notApplicable:0,applicabilityUnresolved:0,decisive:0},tested:0,required,
      witnesses:[],recordWitnesses:[],evidence:'Uncertain'})),
    runs,
    evidenceDiagnostics:claim.clauses.flatMap(({effect})=>runs.map(({schedule,repetition})=>({effect,
      code:'missing-effect-readback',field:'readEffects',message:'No managed readback is available for this effect.',
      affectsCompleteness:true,mayContinue:true,schedule,repetition})))
  };
}

/** Checks scope and internal consistency; origin, transport, and execution authority are separate. */
export async function validateJudgeResponse(value:unknown, expected:JudgeRequest, context:JudgeContext) {
  const data=judgeObject(value,'guide comparisonId observedAt executedAt revision provenance executed releases comparison delivery evidence request');
  judgeAssert(sameJudgeValue(data.request,expected),'returned request scope');
  judgeAssert(sameJudgeValue(data.executed,expected.parameters),'executed parameters');
  judgeAssert(sameJudgeValue(data.guide,context.guide) && await judgeDigest(data.guide)===expected.review.guideDigest,'reviewed guide');
  judgeAssert(sameJudgeValue(data.provenance,expected.provenance) && data.revision===expected.provenance.sourceRevision,'deployment provenance');
  judgeAssert(typeof data.comparisonId==='string' && id.test(data.comparisonId) && data.comparisonId!==expected.requestId &&
    typeof data.observedAt==='number' && Number.isSafeInteger(data.observedAt) && data.observedAt>0 &&
    data.observedAt<=8.64e15 && data.executedAt===new Date(data.observedAt).toISOString() && data.delivery==='Unknown','receipt identity and time');
  const rest=judgeObject(data.evidence,'mode retained scope countSummary verification receiptDigest receiptDigestAlgorithm');
  const {receiptDigest,receiptDigestAlgorithm,...evidence}=rest;
  judgeAssert(receiptDigestAlgorithm==='SHA-256 of canonical JSON snapshot' && typeof receiptDigest==='string' &&
    await judgeDigest({...data,evidence})===receiptDigest,'receipt digest');
  const {schedule,repeats,withhold}=expected.parameters;
  judgeAssert(sameJudgeValue(evidence,{mode:withhold?'withheld':'available',retained:false,
    scope:'synthetic workshop comparison',countSummary:'first-repetition',verification:evidenceSemantics}),'evidence metadata');
  judgeAssert(Array.isArray(data.releases) && data.releases.length===2,'release pair');
  const claim:Claim={...context.guide, id:data.comparisonId, reviewer:'public-synthetic-fixture', confirmedAt:data.observedAt,
    workflow:expected.application, requiredSchedules:[schedule], clauses:expected.review.clauses};
  const seen=new Set<string>([data.comparisonId,expected.requestId]);
  const results=[];
  for (const [side,item] of data.releases.entries()) {
    const selected=expected.releases[side];
    const release=judgeObject(item,'build first retry counts result');
    judgeAssert(release.build===selected.build && sameJudgeValue(release.first,firstHttp) &&
      sameJudgeValue(release.retry,retryHttp),'release or HTTP observations');
    const result=judgeObject(release.result,'build revision configDigest status applicability clauses runs evidenceDiagnostics');
    judgeAssert(Array.isArray(result.runs) && result.runs.length===repeats,'coverage matrix');
    // The managed input key predates the canonical receipt and uses workflow then action.
    const inputSeed=new TextEncoder().encode(JSON.stringify({workflow:expected.application,action:selected.action}));
    const inputKey=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',inputSeed)),
      byte=>byte.toString(16).padStart(2,'0')).join('');
    const runs=result.runs.map((run,index)=>checkRun(run,expected,side,index,seen,inputKey));
    judgeAssert(sameJudgeValue(release.counts,withhold?null:runs[0].counts),'displayed record counts');
    const manifest={...selected,workflow:expected.application,fixtures:judgeSchedules};
    const completeReadback=withhold?null:evaluateManaged({...claim,clauses:context.guide.clauses},manifest,runs,repeats,inputKey);
    // A scoped verdict does not excuse malformed observations returned for other effects.
    judgeAssert(!completeReadback || (completeReadback.evidenceDiagnostics.length===0 &&
      completeReadback.clauses.every(clause=>clause.tested===repeats)), 'complete recorded evidence and trace linkage');
    const clauses=completeReadback?.clauses.filter(clause=>expected.parameters.effects.some(effect=>effect===clause.effect)) ?? [];
    const computed=completeReadback ? {...completeReadback,clauses,
      status:clauses.some(clause=>clause.status===refuted)?refuted:supported
    } : withheldResult(claim,selected,runs);
    judgeAssert(sameJudgeValue(result,computed),'clause verdicts, coverage or witnesses');
    results.push(computed.clauses.map(clause=>({id:clause.effect,version:claim.revision,status:clause.status,applicability:clause.applicability})));
  }
  judgeAssert(sameJudgeValue(data.comparison,compareObligations(results[0],results[1])),'comparison finding or transitions');
}
