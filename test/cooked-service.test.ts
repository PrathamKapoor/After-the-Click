import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createCookedService } from '../src/cooked-service.ts';
import type { ReviewedCookedBinding } from '../src/cooked-service.ts';
import type { TrustedExternalReadback } from '../src/external-comparisons.ts';

const hash = 'a'.repeat(64);
const baseline = 'authentic-9016008';
const mutant = 'seeded-mutant';
const role = 'engineer';
const selection = {baseline, candidate:mutant, confirmed:true};

function binding(value = 1):ReviewedCookedBinding {
  return {id:'review-'+value,project:'cooked' as const,decision:'confirm' as const,revision:hash,
    candidate:{id:'source-call',text:'Pickup service unavailable. Please try again.',revision:hash,
      source:{file:'src/app/api/pickup/route.ts',startLine:91,startColumn:18,endLine:91,endColumn:64,digest:hash}},
    scenario:'saved-response-lost' as const,interpretation:'Consider the same pickup request after a hidden response.',
    reviewer:role,obligations:[{id:'cooked-ticket',semanticVersion:'v'+value,effect:'ticket',predicate:'lte' as const,
      value,unit:'tickets',evidenceRequirements:['cooked-sqlite-v1']}]
  };
}

function controlledRun(change?: (readback:TrustedExternalReadback)=>void) {
  const side = (revision:string) => ({revision,sourceDigest:hash,configDigest:hash,adapter:'cooked-sqlite-v1',
    cases:[{scenario:'saved',repetition:1,logicalRequest:'req-'+revision,cutoffNs:'200',payloadDigest:hash,attempts:2}]});
  const readbacks = [baseline,mutant].map((revision):[string,TrustedExternalReadback]=>{
    const records = revision===mutant ? ['row-1','row-2'] : ['row-1'];
    const readback:TrustedExternalReadback = {project:'cooked',action:'pickup',revision,sourceDigest:hash,configDigest:hash,
      scenario:'saved',repetition:1,logicalRequest:'req-'+revision,cutoffNs:'200',completedNs:'100',terminalAttempts:[1,2],
      conditions:{'saved-response-lost':'established'},
      intent:{owner:'fixture-owner',retryOwner:'fixture-owner',requestKey:'fixture-key',retryKey:'fixture-key',
        payloadDigest:hash,retryPayloadDigest:hash,firstNs:'20',retryNs:'30'},
      reads:['ticket','held'].map(effect=>({effect,count:records.length,observedNs:'150',complete:true,records:[...records]}))};
    if (revision===mutant) change?.(readback);
    return [revision,readback];
  });
  return {input:{schemaVersion:1,project:'cooked',action:'pickup',policy:'local-synthetic',
    baseline:side(baseline),candidate:side(mutant)},readbacks,report:{runs:[]}};
}

test('background collection exposes its observed phase, isolates owners and never promotes a cancelled run', async t => {
  const db = new DatabaseSync(':memory:');
  let calls=0;
  const service = createCookedService(db,{skipSourceCheck:true,runner:async({signal,onProgress})=>{
    calls++;
    onProgress({phase:'authentic'});
    if (calls===1) await new Promise<void>((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
    return controlledRun();
  }});
  t.after(async()=>{await service.close();db.close();});
  const guidance=binding();
  const review=service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const attempt=service.start(role,role,review.id);
  assert.equal(service.get(role,role,attempt.id).status,'running');
  await Promise.resolve();
  const pending=service.get(role,role,attempt.id);
  assert.equal('phase' in pending && pending.phase,'authentic');
  assert.throws(()=>service.start(role,role,review.id), /active Cooked comparison/);
  assert.throws(()=>service.cancel('other',role,attempt.id), /unavailable/);
  service.cancel(role,role,attempt.id);
  await assert.rejects(attempt.done,/cancelled/);
  assert.equal(service.get(role,role,attempt.id).status,'incomplete');
  assert.throws(()=>service.reevaluate(role,role,attempt.id,'available'), /incomplete/);
  const repeated=await service.run(role,role,review.id);
  assert.notEqual(repeated.id,attempt.id);
  assert.equal(repeated.finding,'Regression');
});

test('a restart sees an unfinished collection as incomplete, and reset blocks late completion', async t => {
  const db=new DatabaseSync(':memory:');
  let finish!:()=>void;
  const paused=new Promise<void>(resolve=>{finish=resolve;});
  const service=createCookedService(db,{skipSourceCheck:true,runner:async()=>{await paused;return controlledRun();}});
  t.after(async()=>{finish();await service.close();db.close();});
  const guidance=binding();
  const review=service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const attempt=service.start(role,role,review.id);
  const resumed=createCookedService(db,{skipSourceCheck:true});
  const saved=resumed.get(role,role,attempt.id);
  assert.equal(saved.status,'incomplete');
  assert.match('reason' in saved?String(saved.reason):'',/interrupted/);
  assert.throws(()=>resumed.reevaluate(role,role,attempt.id,'available'),/incomplete/);
  service.reset(role);
  finish();
  await assert.rejects(attempt.done,/cancelled/);
  assert.deepEqual(resumed.list(role,role),[]);
});

test('approved semantics change the result on the exact same stored evidence', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let collections = 0;
  let current = 'review-1';
  const service = createCookedService(db,{skipSourceCheck:true,runner:async()=>{collections++;return controlledRun();},
    validateBinding:(_owner,selection)=>selection.id===current});
  const review = service.review(role,role,{...selection,guidanceReviewId:'review-1'},binding());
  const run = await service.run(role,role,review.id);
  assert.equal(run.finding,'Regression');
  assert.equal(run.sourceClaim?.status,'Unverified for this run');
  assert.equal(run.sourceClaim?.observed,false);
  assert.equal(run.binding?.candidate.text,binding().candidate.text);
  assert.equal(service.reevaluate(role,role,run.id,'missing').finding,'Unresolved comparison');
  assert.equal(service.reevaluate(role,role,run.id,'available').finding,'Regression');

  current = 'review-2';
  assert.throws(() => service.get(role,role,run.id), /source changed|mapping changed|review changed/);
  const changed = service.review(role,role,{...selection,guidanceReviewId:'review-2'},binding(2));
  const changedRun = await service.run(role,role,changed.id,run.id);
  assert.equal(changedRun.finding,'No alert');
  assert.equal(changedRun.evidenceDigest,run.evidenceDigest);
  assert.equal(changedRun.sourceRunId,run.id);
  const currentClause = changedRun.candidate.clauses[0];
  assert.equal('semanticVersion' in currentClause && currentClause.semanticVersion,'v2');
  assert.equal(collections,1);

  const control = service.review(role,role,{...selection,candidate:baseline,guidanceReviewId:'review-2'},binding(2));
  assert.equal((await service.run(role,role,control.id,run.id)).finding,'No alert');
  await assert.rejects(service.run('other',role,changed.id,run.id), /unavailable/);
  assert.throws(() => service.review(role,role,selection), /guidance review/);
});

test('native HTTP alone cannot establish pre-write failure or successful recovery',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const service=createCookedService(db,{skipSourceCheck:true,runner:async()=>controlledRun(row=>{
    row.conditions={'native-503-prewrite':'established'};
    Object.assign(row,{native503:{firstStatus:503,retryStatus:200}});
  })});
  const guidance={...binding(),scenario:'native-503-prewrite' as const};
  const review=service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const run=await service.run(role,role,review.id);
  assert.equal(run.finding,'Unresolved comparison');
  assert.equal(run.sourceClaim?.observed,false);
  assert.equal(service.inspectInvestigation(role,role,run.id,['native-fault-boundary']).checks[0].available,false);
});

test('sealed native proof enables evaluation, survives reopen and fails closed when withheld',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const fault={firstStatus:503,firstError:binding().candidate.text,retryStatus:200,beforeObservedNs:'10',
    failureObservedNs:'25',beforePayloadDigest:hash,failurePayloadDigest:hash,beforeTickets:0,failureTickets:0,
    beforeReceipt:false,failureReceipt:false};
  const options={skipSourceCheck:true,runner:async()=>{
    const evidence=controlledRun();
    for (const [,row] of evidence.readbacks) {
      row.conditions={'native-503-prewrite':'established'};
      Object.assign(row,{native503:fault});
    }
    return evidence;
  }};
  const service=createCookedService(db,options);
  const guidance={...binding(),scenario:'native-503-prewrite' as const};
  const review=service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const run=await service.run(role,role,review.id);
  assert.equal(run.finding,'Regression');
  assert.equal(run.sourceClaim?.observed,true);
  const recovered=createCookedService(db,options);
  assert.equal(recovered.inspectInvestigation(role,role,run.id,['native-fault-boundary','terminal-records']).finding,'Regression');
  assert.throws(()=>recovered.inspectInvestigation(role,role,run.id,['retry-scope']),/approved/);
  recovered.reevaluate(role,role,run.id,'missing');
  const missing=recovered.inspectInvestigation(role,role,run.id,['native-fault-boundary','terminal-records']);
  assert.equal(missing.finding,'Unresolved comparison');
  assert.equal(missing.checks[0].available,false);
  assert.equal(recovered.reevaluate(role,role,run.id,'available').finding,'Regression');
});

test('investigation leaves malformed timing visible to terminal evidence validation',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const service=createCookedService(db,{skipSourceCheck:true,runner:async()=>controlledRun(row=>{
    row.reads.push({...row.reads[0],observedNs:'malformed'});
  })});
  const guidance=binding();
  const review=service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const run=await service.run(role,role,review.id);
  assert.equal(run.finding,'Unresolved comparison');
  assert.equal(service.inspectInvestigation(role,role,run.id,['retry-scope','terminal-records']).finding,'Unresolved comparison');
});

test('Cooked storage sanitization preserves duplicate, conflicting and mismatched identities', async t => {
  const scenarios = {
    'duplicate records': (row:TrustedExternalReadback) => {row.reads[0].records=['row-1','row-1'];},
    'conflicting equal-cardinality reads': (row:TrustedExternalReadback) => {
      row.reads.push({...row.reads[0],records:['different-1','different-2']});
    },
    'mismatched owner': (row:TrustedExternalReadback) => {row.intent.retryOwner='different-owner';},
    'mismatched request': (row:TrustedExternalReadback) => {row.intent.retryKey='different-request';}
  };
  for (const [name,change] of Object.entries(scenarios)) await t.test(name, async t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const runner = async()=>controlledRun(change);
    const service = createCookedService(db,{skipSourceCheck:true,runner});
    const review = service.review(role,role,{...selection,guidanceReviewId:'review-1'},binding());
    const run = await service.run(role,role,review.id);
    assert.equal(run.candidate.status,'Unresolved');
    const restored = createCookedService(db,{skipSourceCheck:true,runner}).get(role,role,run.id);
    assert.equal('finding' in restored && restored.finding,'Unresolved comparison');
  });
});

test('Cooked reviewed comparison persists and re-evaluates trusted evidence', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const runner = async()=>controlledRun();
  const service=createCookedService(db,{clock:()=>100,runner,skipSourceCheck:true});
  const guidance = binding();
  const review=service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const run=await service.run(role,role,review.id);
  assert.equal(run.finding,'Regression');
  assert.equal(run.recommendations.length,3);
  assert.ok(run.recommendations.every(item=>item.evidence.length>0));
  assert.ok(run.recommendations.every(item=>!/email (?:was )?delivered|safe to retry/i.test(item.text)));

  const missing=service.reevaluate(role,role,run.id,'missing');
  assert.equal(missing.finding,'Unresolved comparison');
  assert.ok(missing.recommendations.every(item=>item.evidence.length===0));
  assert.ok(missing.recommendations.every(item=>!/email (?:was )?delivered|safe to retry/i.test(item.text)));
  assert.equal(service.reevaluate(role,role,run.id,'available').finding,'Regression');

  const restored=createCookedService(db,{clock:()=>100,runner,skipSourceCheck:true});
  const saved = restored.get(role,role,run.id);
  assert.equal('finding' in saved && saved.finding,'Regression');
  assert.throws(()=>restored.get('other',role,run.id),/unavailable/);
  const reverse=service.review(role,role,{baseline:mutant,candidate:baseline,confirmed:true,guidanceReviewId:guidance.id},guidance);
  assert.equal((await service.run(role,role,reverse.id,run.id)).finding,'Possible fix in tested cases');
});

test('investigation only reveals performed checks and one record can resolve existence', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const service = createCookedService(db,{skipSourceCheck:true,runner:async()=>controlledRun()});
  const guidance = binding();
  guidance.obligations[0].predicate = 'exists';
  const review = service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const run = await service.run(role,role,review.id);
  const initial = service.inspectInvestigation(role,role,run.id,[]);
  assert.deepEqual(initial.checks,[]);
  assert.equal(initial.finding,'Unresolved comparison');
  assert.equal(initial.outcomes.candidate[0].status,'Unresolved');

  const premature = service.inspectInvestigation(role,role,run.id,['ticket-existence']);
  assert.equal(premature.checks[0].available,false);
  assert.equal(premature.outcomes.candidate[0].status,'Unresolved');
  const fact = service.inspectInvestigation(role,role,run.id,['retry-scope','ticket-existence']);
  assert.equal(fact.checks.length,2);
  assert.equal(fact.checks[0].available,true);
  assert.equal(fact.outcomes.candidate[0].status,'Supported in tested cases');
  assert.equal(fact.outcomes.baseline[0].status,'Supported in tested cases');
  assert.equal(fact.finding,'No alert');
  assert.throws(()=>service.inspectInvestigation('other',role,run.id,['retry-scope']),/unavailable/);
  assert.throws(()=>service.inspectInvestigation(role,'student',run.id,['retry-scope']),/reviewer/);
});

test('record checks disclose lower bounds, terminal completeness and true conflicts separately', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const service = createCookedService(db,{skipSourceCheck:true,runner:async()=>controlledRun()});
  const guidance = binding();
  guidance.obligations.push({...guidance.obligations[0],id:'cooked-held',effect:'held',unit:'credits'});
  const review = service.review(role,role,{...selection,guidanceReviewId:guidance.id},guidance);
  const run = await service.run(role,role,review.id);
  const lower = service.inspectInvestigation(role,role,run.id,['retry-scope','ticket-records']);
  assert.equal(lower.outcomes.candidate[0].status,'Refuted');
  assert.equal(lower.outcomes.candidate[1].status,'Unresolved');
  assert.equal(lower.outcomes.baseline[0].status,'Unresolved');
  assert.match(lower.checks[1].summary,/seeded-mutant showed at least 2 for ticket/);
  const derived = service.inspectInvestigation(role,role,run.id,['retry-scope','ticket-records','held-credits']);
  assert.equal(derived.outcomes.candidate[1].status,'Refuted');
  assert.match(derived.checks[2].summary,/same order identities/);
  const terminal = service.inspectInvestigation(role,role,run.id,['retry-scope','ticket-records','terminal-records']);
  assert.equal(terminal.finding,'Regression');
  assert.equal(terminal.outcomes.baseline[0].status,'Supported in tested cases');

  const conflictService = createCookedService(db,{skipSourceCheck:true,runner:async()=>controlledRun(row=>{
    row.reads.push({...row.reads[0],records:['row-1','different-record']});
  })});
  const broken = await conflictService.run(role,role,review.id);
  const disagreed = conflictService.inspectInvestigation(role,role,broken.id,['retry-scope','terminal-records']);
  assert.equal(disagreed.checks[1].conflict,true);
  assert.equal(disagreed.outcomes.candidate[0].status,'Unresolved');
  assert.equal(disagreed.outcomes.baseline[0].status,'Supported in tested cases');
});

test('evidence revisions survive restoration and reused evidence retains its original expiry', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let now = 0;
  const service = createCookedService(db,{clock:()=>now,skipSourceCheck:true,runner:async()=>controlledRun()});
  const guidance = binding();
  const input = {...selection,guidanceReviewId:guidance.id};
  const review = service.review(role,role,input,guidance);
  const run = await service.run(role,role,review.id);
  const initial = service.investigationSource(role,role,run.id);
  const hidden = service.reevaluate(role,role,run.id,'missing');
  assert.equal(hidden.evidenceRevision,initial.evidenceRevision+1);
  const unavailable = service.inspectInvestigation(role,role,run.id,['retry-scope','terminal-records']);
  assert.equal(unavailable.checks[1].available,false);
  assert.equal(unavailable.finding,'Unresolved comparison');
  const restored = service.reevaluate(role,role,run.id,'available');
  assert.equal(restored.evidenceRevision,hidden.evidenceRevision+1);
  assert.equal(restored.evidenceDigest,hidden.evidenceDigest);
  assert.equal(service.reevaluate(role,role,run.id,'available').evidenceRevision,restored.evidenceRevision);

  now = 100;
  const reuseReview = service.review(role,role,input,guidance);
  const reused = await service.run(role,role,reuseReview.id,run.id);
  now = 86_400_001;
  assert.throws(()=>service.get(role,role,run.id),/unavailable/);
  assert.throws(()=>service.get(role,role,reused.id),/unavailable/);
});
