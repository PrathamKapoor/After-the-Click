import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommendExperiment, EXPERIMENT_SCENARIOS, EVIDENCE_KINDS, type ExperimentCapability, type PlannerInput } from '../src/platform/experiment-planner.ts';
const scope={effectId:'checkout',operation:'POST /checkout',revisionDigest:'a'.repeat(64)};
const cap=(id:string, overrides:Partial<ExperimentCapability>={}):ExperimentCapability=>({id,...scope,scenario:'response-loss',collectorIds:['independent-db','runner-http'],evidenceKinds:[...EVIDENCE_KINDS],estimated:{steps:2,costCents:0,timeoutMs:1000},permission:'approved',...overrides});
const plan=(capabilities:ExperimentCapability[], overrides:Partial<PlannerInput>={})=>recommendExperiment({scope,obligationKind:'idempotent_retry',remaining:{steps:5,costCents:50,timeoutMs:5000},capabilities,...overrides});
test('every declared fault selects only an explicit matching capability',()=>{
  for(const scenario of EXPERIMENT_SCENARIOS){
    const outcome=plan([cap('exact',{scenario})],{desiredScenarios:[scenario]});
    assert.equal(outcome.status,'selected');
    if(outcome.status==='selected'){assert.equal(outcome.recommendation.scenario,scenario);assert.equal(outcome.recommendation.capabilityId,'exact');}
    const wrong=EXPERIMENT_SCENARIOS.find(other=>other!==scenario)!;
    assert.equal(plan([cap('wrong',{scenario:wrong})],{desiredScenarios:[scenario]}).status,'abstained');
  }
});
test('scope, authorization, budget, available authoritative evidence are hard filters',()=>{
  const cases:[ExperimentCapability, string][]=[
    [cap('revision',{revisionDigest:'b'.repeat(64)}),'scope-mismatch'],[cap('operation',{operation:'POST /other'}),'scope-mismatch'],[cap('effect',{effectId:'other'}),'scope-mismatch'],
    [cap('forbidden',{permission:'forbidden'}),'permission-forbidden'],[cap('unsupported',{evidenceKinds:['response']}),'insufficient-evidence-capability'],
    [cap('budget',{estimated:{steps:6,costCents:0,timeoutMs:1000}}),'budget-exhausted'],[cap('negative',{estimated:{steps:1,costCents:-1,timeoutMs:1000}}),'invalid-capability']];
  for(const [capability,reason] of cases){const outcome=plan([capability]);assert.equal(outcome.status,'abstained');assert.equal(outcome.exclusions[0].reason,reason);}
  const ambiguous=plan([cap('same'),cap('same',{permission:'forbidden'})]);assert.equal(ambiguous.status,'abstained');assert.ok(ambiguous.exclusions.every(row=>row.reason==='ambiguous-id'));
  assert.equal(plan([cap('x')],{remaining:{steps:0,costCents:50,timeoutMs:5000}}).status,'abstained');
});
test('permission expansion is a proposal rather than a selection',()=>{
  const pending=cap('pending',{permission:'needs-approval',estimated:{steps:1,costCents:0,timeoutMs:50}});
  const decision=plan([pending]);assert.equal(decision.status,'approval-required');if(decision.status==='approval-required'){assert.equal(decision.proposed.capabilityId,'pending');assert.ok(!('recommendation' in decision));}
  const approved=plan([pending,cap('approved')]);assert.equal(approved.status,'selected');if(approved.status==='selected')assert.equal(approved.recommendation.capabilityId,'approved');
});
test('follow-up cannot repeat disputed collectors or attempted work',()=>{
  const options=[cap('old'),cap('new',{collectorIds:['different-db','different-http']})];
  const outcome=plan(options,{conflictingCollectorIds:['independent-db'],attemptedCapabilityIds:['old'],missingEvidence:['delivery']});assert.equal(outcome.status,'selected');if(outcome.status==='selected'){assert.equal(outcome.recommendation.capabilityId,'new');assert.ok(outcome.recommendation.requiredEvidence.includes('delivery'));}
  assert.equal(plan([cap('same')],{conflictingCollectorIds:['runner-http']}).status,'abstained');
  assert.equal(plan([cap('old')],{attemptedCapabilityIds:['old']}).status,'abstained');
  assert.equal(plan([cap('x',{evidenceKinds:['durable-records','retry-pair','terminal','fault-observation']})],{missingEvidence:['delivery']}).status,'abstained');
});
test('ranking is deterministic and accounts for information and estimated resource demand',()=>{
  const a=cap('a',{estimated:{steps:1,costCents:0,timeoutMs:100}}), b=cap('b',{estimated:{steps:3,costCents:30,timeoutMs:5000}});
  for(const options of [[b,a],[a,b]]){const outcome=plan(options);assert.equal(outcome.status,'selected');if(outcome.status==='selected'){assert.equal(outcome.recommendation.capabilityId,'a');assert.ok(outcome.recommendation.estimatedInformationGain>0);}}
  const tie=plan([cap('z'),cap('a')]);assert.equal(tie.status,'selected');if(tie.status==='selected')assert.equal(tie.recommendation.capabilityId,'a');
  assert.equal(plan([]).status,'abstained');
});

test('sequential retry is an explicit baseline, never a substitute for a requested fault',()=>{
  const baseline=cap('sequential',{scenario:'sequential-retry',evidenceKinds:['durable-records','retry-pair','terminal']});
  assert.equal(plan([baseline],{desiredScenarios:['sequential-retry']}).status,'selected');
  assert.equal(plan([baseline],{desiredScenarios:['concurrent-retries']}).status,'abstained');
  assert.equal(plan([baseline],{desiredScenarios:['double-click']}).status,'abstained');
  assert.equal(plan([baseline],{desiredScenarios:['response-loss']}).status,'abstained');
});
