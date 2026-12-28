import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { analyseProject, confirmManifest } from '../src/source-analysis.ts';
import { bindRuntimeEvidence, compareRuntimeEvidence } from '../src/evidence-bridge.ts';
import type { ReviewedEvidenceClaim, TrustedCaseReadback } from '../src/evidence-bridge.ts';

const library = fileURLToPath(new URL('../fixtures/source-analysis/library/',import.meta.url));
const analysis = analyseProject(library);
const confirmed = confirmManifest(analysis,analysis.manifest);
const project = 'library-test';
const claim: ReviewedEvidenceClaim = {schemaVersion:1,status:'CONFIRMED',project,id:'once-after-timeout',revision:1,
  requiredCases:['response-lost','never-started'],attempts:2, clauses:[
    {effect:'hold',operator:'eq',value:1},{effect:'slip',operator:'lte',value:1}
  ]};
const start = '1800000000000000001';
const end = '1800000000000000010';
const finalised = '1800000000000000020';
const cutoff = '1800000000000000030';
const traceId = '112233445566778899aabbccddeeff00';
const candidateSpan = (name: string, id: number) => ({name,traceId,spanId:id.toString().padStart(16,'0'),
  startTimeUnixNano:start,endTimeUnixNano:end,status:{code:1}});
const trace = {resourceSpans:[{scopeSpans:[{spans:[
  candidateSpan('library.hold',1),candidateSpan('library.slip',2),candidateSpan('library.slip',3)
]}]}]};
const sources = [
  {effect:'hold',node:confirmed.nodes.find(node=>node.label==='sql:write:inventory')!.id,spanName:'library.hold'},
  {effect:'slip',node:confirmed.nodes.find(node=>node.label==='queue:enqueue')!.id,spanName:'library.slip'}
];
function scenario(configDigest: string, overrides: {project?:string;sourceDigest?:string}={}) {
  return bindRuntimeEvidence({
    project,configDigest,role:'engineer',manifest:confirmed,claim,
    mapping:{schemaVersion:1,project,sourceDigest:confirmed.sourceDigest,configDigest,role:'engineer',effects:sources,...overrides},
    cases:claim.requiredCases.map(id=>({id,logicalRequest:'request-'+id,cutoffNs:cutoff,
      trace,attemptBySpan:{'span-1':1,'span-2':1,'span-3':2}}))
  });
}

test('mapped OTLP attempts retain provenance but cannot prove commits or a verdict', () => {
  const baseline = scenario('a'.repeat(64));
  const candidate = scenario('b'.repeat(64));
  const event = candidate.cases[0].events[2];
  assert.equal(event.effect,'slip');
  assert.equal(event.attempt,2);
  assert.equal(event.trace,'trace-1');
  assert.equal(event.authority,'reported-telemetry');
  assert.equal(event.durableCommit,'unknown');
  assert.equal(candidate.role,'engineer');
  assert.equal(candidate.cases[0].cutoffNs,cutoff);
  const comparison = compareRuntimeEvidence(baseline,candidate,claim);
  assert.equal(comparison.finding,'Unresolved comparison');
  assert.equal(comparison.candidate.status,'Unresolved');
  assert.throws(() => scenario('b'.repeat(64),{project:'different'}),/scope/);
  assert.throws(() => scenario('b'.repeat(64),{sourceDigest:'c'.repeat(64)}),/scope/);
  assert.throws(() => compareRuntimeEvidence(baseline,candidate,{...claim,revision:2}),/incompatible comparison/);
  assert.throws(() => compareRuntimeEvidence(baseline,{...candidate,role:'reviewer'},claim),/incompatible comparison/);
});

test('a scoped bridge withholds future events and later status from an in-progress span', () => {
  const configDigest = 'a'.repeat(64);
  const first = candidateSpan('library.hold',1);
  const late = {...candidateSpan('library.slip',2),startTimeUnixNano:finalised,endTimeUnixNano:cutoff};
  const ongoing = {...candidateSpan('library.slip',3),endTimeUnixNano:finalised,
    parentSpanId:late.spanId,status:{code:2}};
  const binding = bindRuntimeEvidence({
    project,configDigest,role:'engineer',manifest:confirmed,claim,
    mapping:{schemaVersion:1,project,sourceDigest:confirmed.sourceDigest,configDigest,role:'engineer',effects:sources},
    cases:[{id:'response-lost',logicalRequest:'request-limited',cutoffNs:end,
      trace:{resourceSpans:[{scopeSpans:[{spans:[first,late,ongoing]}]}]}}]
  });
  assert.deepEqual(binding.cases[0].events.map(event=>event.id),['span-1','span-3']);
  assert.deepEqual(binding.cases[0].events[1],{...binding.cases[0].events[1],endedNs:null,elapsedNs:null,
    status:'UNSET',completion:'partial',parent:null,parentState:'missing'});
  assert.equal(binding.cases[0].partial,true);
});

test('separate terminal readback proves one counterexample while unrelated incomplete records stay unknown', () => {
  const baseline = scenario('a'.repeat(64));
  const candidate = scenario('b'.repeat(64));
  const valid = (set: typeof baseline, binding: (typeof baseline)['cases'][number]): TrustedCaseReadback => ({
    project:set.project,role:set.role,sourceDigest:set.sourceDigest,configDigest:set.configDigest,
    caseId:binding.id,logicalRequest:binding.logicalRequest,terminalAttempts:[1,2],finalisedNs:finalised,
    reads:['hold','slip'].map(effect=>({authority:'trusted-ledger',effect,ref:'record-'+effect,count:
      set===candidate && binding.id==='response-lost' && effect==='slip' ? 2 : 1,
    observedNs:cutoff,complete: !(set===candidate && binding.id==='never-started')}))
  });
  const result = compareRuntimeEvidence(baseline,candidate,claim,valid);
  assert.equal(result.baseline.status,'Supported in tested cases');
  assert.equal(result.candidate.status,'Refuted');
  assert.equal(result.finding,'Regression');
  assert.deepEqual(result.candidate.clauses.map(clause=>clause.status),['Unresolved','Refuted']);
  assert.deepEqual(result.candidate.clauses[1].witnesses,[{caseId:'response-lost',records:[],references:['record-slip']}]);
  const stale = compareRuntimeEvidence(baseline,candidate,claim,(set,binding) => ({
    ...valid(set,binding),reads:valid(set,binding).reads.map(row=>({...row,observedNs:start}))
  }));
  assert.equal(stale.finding,'Unresolved comparison');
  const conflict = compareRuntimeEvidence(baseline,candidate,claim,(set,binding) => ({
    ...valid(set,binding),reads:[...valid(set,binding).reads,{authority:'trusted-ledger',effect:'slip',ref:'record-extra',
      count:1,observedNs:cutoff,complete:true}]
  }));
  assert.equal(conflict.candidate.status,'Unresolved');
});
