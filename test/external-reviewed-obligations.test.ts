import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authoritativeExternalCaseMatches, evaluateExternalComparison } from '../src/external-comparisons.ts';
import type { ReviewedExternalObligations, TrustedExternalCollector } from '../src/external-comparisons.ts';
import type { ConditionEvidence } from '../src/obligations.ts';

const hash='a'.repeat(64);
const coordinate={scenario:'saved',repetition:1};
const side=(revision:string)=>({revision,sourceDigest:hash,configDigest:hash,adapter:'test-readback',
  cases:[{...coordinate,logicalRequest:'request-'+revision,cutoffNs:'200',payloadDigest:hash,attempts:2}]});
const input={schemaVersion:1,project:'cooked',action:'pickup',policy:'test',
  baseline:side('reference'),candidate:side('mutant')};
const review:ReviewedExternalObligations={requiredCases:[coordinate],retryWindowMs:60000,obligations:[
  {id:'pickup-ticket-count',semanticVersion:'1',effect:'ticket',unit:'tickets',text:'Exactly one ticket after the retry',
    predicate:{kind:'conditional',condition:'saved-response-lost',then:{kind:'eq',value:1}}}
]};

const collector:TrustedExternalCollector=(side,item)=>{
  const records=side.revision==='reference' ? ['ticket-A'] : ['ticket-B','ticket-C'];
  return {project:input.project,action:input.action,revision:side.revision,sourceDigest:hash,configDigest:hash,
    scenario:item.scenario,repetition:item.repetition,logicalRequest:item.logicalRequest,cutoffNs:item.cutoffNs,
    completedNs:'100',terminalAttempts:[1,2],conditions:{'saved-response-lost':'established'},
    intent:{owner:'owner',retryOwner:'owner',requestKey:'request',retryKey:'request',payloadDigest:hash,
      retryPayloadDigest:hash,firstNs:'20',retryNs:'30'},
    reads:[{effect:'ticket',count:records.length,observedNs:'150',complete:true,records,
      recordIdentifiers:Object.fromEntries(records.map(id=>[id,{requestKey:'request'}]))}]};
};

test('the server review changes the result on identical evidence and replaces imported clauses',()=>{
  const transport={...input,claim:{schemaVersion:1,clauses:[{effect:'irrelevant'}]}};
  const exact=evaluateExternalComparison(transport,'reviewer',collector,review);
  const changed:ReviewedExternalObligations={...review,obligations:[{...review.obligations[0],semanticVersion:'2',
    text:'At least one ticket after the retry',predicate:{kind:'conditional',condition:'saved-response-lost',then:{kind:'gte',value:1}}}]};
  const minimum=evaluateExternalComparison(transport,'reviewer',collector,changed);

  assert.equal(exact.finding,'Regression');
  assert.equal(minimum.finding,'No alert');
  assert.deepEqual(exact.transitions,[{id:'pickup-ticket-count',
    baseline:{id:'pickup-ticket-count',version:'1',status:'Supported in tested cases',applicability:'applicable',applicableCases:['saved:1']},
    candidate:{id:'pickup-ticket-count',version:'1',status:'Refuted',applicability:'applicable',applicableCases:['saved:1']},transition:'Newly contradicted'}]);
  assert.equal(minimum.transitions[0].candidate?.version,'2');
  assert.deepEqual(exact.candidate.clauses,[{...review.obligations[0],status:'Refuted',tested:1,required:1,applicability:'applicable',
    coverage:{applicable:1,notApplicable:0,applicabilityUnresolved:0,decisive:1},
    witnesses:[{...coordinate,count:2,records:['ticket-B','ticket-C']}]}]);
  assert.notEqual(exact.materialDigest,minimum.materialDigest);
});

test('only scoped collector trigger evidence activates a reviewed conditional obligation',()=>{
  const forged={...input,conditions:{'saved-response-lost':'established'},provenance:{sourceText:'Please try again'}};
  const unestablished:(ConditionEvidence|undefined)[]=[undefined,{'saved-response-lost':'not-established'},
    {'pickup-unavailable':'established'}];
  for (const conditions of unestablished) {
    const result=evaluateExternalComparison(forged,'reviewer',(side,item)=>({...collector(side,item)!,conditions}),review);
    assert.equal(result.candidate.status,'Unresolved');
    assert.deepEqual(result.candidate.clauses[0].witnesses,[]);
  }
  const mismatched=evaluateExternalComparison(forged,'reviewer',
    (side,item)=>({...collector(side,item)!,logicalRequest:'unrelated-request'}),review);
  assert.equal(mismatched.candidate.status,'Unresolved');
  assert.equal(evaluateExternalComparison(forged,'reviewer',undefined,review).candidate.status,'Unresolved');
  assert.throws(()=>evaluateExternalComparison({...forged,reviewed:review},'reviewer',collector),/claim/);
});

test('reviewed uniqueness and count clauses can share a record-backed effect',()=>{
  const unique={...review.obligations[0],id:'pickup-ticket-per-request',text:'Unique ticket per request',
    predicate:{kind:'unique',businessIdentifier:'requestKey'}} as const;
  const exists={...review.obligations[0],predicate:{kind:'exists'}} as const;
  const bindings={...review,obligations:[unique,exists]};
  const result=evaluateExternalComparison(input,'reviewer',collector,bindings);
  assert.equal(result.finding,'Regression');
  assert.deepEqual(result.candidate.clauses.map(clause=>[clause.effect,clause.status]),
    [['ticket','Refuted'],['ticket','Supported in tested cases']]);
  assert.deepEqual(result.candidate.clauses[0].witnesses[0].records,['ticket-B','ticket-C']);

  const withoutKeys=evaluateExternalComparison(input,'reviewer',(side,item)=>{
    const readback=collector(side,item)!;
    readback.reads[0].recordIdentifiers=undefined;
    return readback;
  },bindings);
  assert.equal(withoutKeys.candidate.clauses[0].status,'Unresolved');
  assert.equal(withoutKeys.candidate.clauses[1].status,'Supported in tested cases');
  assert.throws(()=>evaluateExternalComparison(input,'reviewer',collector,{...review,obligations:[unique,unique]}),/duplicate/);
  assert.throws(()=>evaluateExternalComparison(input,'reviewer',collector,{...review,obligations:[]}),/obligations/);
});

test('investigation scope and conflict diagnostics reuse the evaluator checks',()=>{
  const candidate=input.candidate;
  const item=candidate.cases[0];
  const row=collector(candidate,item)!;
  assert.equal(authoritativeExternalCaseMatches(input.project,input.action,candidate,item,60000,row),true);
  assert.equal(authoritativeExternalCaseMatches(input.project,input.action,candidate,item,60000,{
    ...row,intent:{...row.intent,retryOwner:'unrelated-owner'}
  }),false);
  const result=evaluateExternalComparison(input,'reviewer',(side,item)=>{
    const readback=collector(side,item)!;
    if (side.revision==='mutant') readback.reads.push({
      effect:'ticket',count:1,observedNs:'150',complete:true,records:['private-conflicting-id']
    });
    return readback;
  },review);
  assert.deepEqual(result.candidate.diagnostics,[{id:'pickup-ticket-count',...coordinate,status:'Unresolved',
    reason:'Conflicting observations',applicability:'applicable',excludedObservations:[]}]);
  assert.doesNotMatch(JSON.stringify(result),/private-conflicting-id/);
});

test('a separately reviewed adapter mapping must cover the same effect, unit, authority and boundary',()=>{
  const crossAdapter={...input,candidate:{...input.candidate,adapter:'alternate-readback'}};
  const rejected=evaluateExternalComparison(crossAdapter,'reviewer',collector,review);
  assert.equal(rejected.comparisonDisposition,'unsupported-adapter');
  assert.equal(rejected.evidenceDiagnostics[0].code,'adapter-compatibility-required');
  assert.equal(rejected.finding,'Unresolved comparison');
  const mapping={baselineAdapter:'test-readback',candidateAdapter:'alternate-readback',
    authority:'operator-reviewed-readback',boundary:'terminal',effects:[{effect:'ticket',unit:'tickets'}]} as const;
  const accepted=evaluateExternalComparison(crossAdapter,'reviewer',collector,{...review,adapterCompatibility:mapping});
  assert.equal(accepted.comparisonDisposition,'evaluated');
  assert.equal(accepted.finding,'Regression');
  const incompatible=evaluateExternalComparison(crossAdapter,'reviewer',collector,
    {...review,adapterCompatibility:{...mapping,effects:[{effect:'ticket',unit:'people'}]}});
  assert.equal(incompatible.comparisonDisposition,'incomparable-evidence');
  assert.equal(incompatible.candidate.status,'Unresolved');
  const current=evaluateExternalComparison(crossAdapter,'reviewer',collector,
    {...review,adapterCompatibility:{...mapping,boundary:'current'}});
  assert.equal(current.comparisonDisposition,'incomparable-evidence');
  assert.equal(current.evidenceDiagnostics[0].code,'adapter-boundary-mismatch');
});

test('newly applicable refutation stays distinct from behavioural regression',()=>{
  const result=evaluateExternalComparison(input,'reviewer',(side,item)=>({...collector(side,item)!,
    conditions:{'saved-response-lost':side.revision==='reference'?'not-established':'established'}}),review);
  assert.equal(result.baseline.clauses[0].applicability,'not-applicable');
  assert.equal(result.baseline.clauses[0].status,'Unresolved');
  assert.equal(result.candidate.clauses[0].applicability,'applicable');
  assert.equal(result.candidate.clauses[0].status,'Refuted');
  assert.equal(result.transitions[0].transition,'Newly applicable');
  assert.equal(result.finding,'Unresolved comparison');
});

test('not-applicable clauses do not increase evidence coverage or mask an applicable success',()=>{
  const applicable={...review.obligations[0],id:'ticket-exists',predicate:{kind:'exists'}} as const;
  const result=evaluateExternalComparison(input,'reviewer',(side,item)=>({...collector(side,item)!,
    conditions:{'saved-response-lost':'not-established'}}),{...review,obligations:[...review.obligations,applicable]});
  assert.equal(result.candidate.status,'Supported in tested cases');
  assert.equal(result.candidate.clauses[0].tested,0);
  assert.deepEqual(result.candidate.clauses[0].coverage,{applicable:0,notApplicable:1,applicabilityUnresolved:0,decisive:0});
  assert.equal(result.transitions.find(row=>row.id==='pickup-ticket-count')?.transition,'Persisting non-applicability');
});

test('malformed trusted reads leave the effect unresolved and retain a serializable field diagnostic',()=>{
  const result=evaluateExternalComparison(input,'reviewer',(side,item)=>{
    const readback=collector(side,item)!;
    if (side.revision==='mutant') readback.reads.push({...readback.reads[0],count:-1});
    return readback;
  },review);
  assert.equal(result.candidate.status,'Unresolved');
  const diagnostic=JSON.parse(JSON.stringify(result)).evidenceDiagnostics.find(
    (entry:{code:string})=>entry.code==='invalid-count');
  assert.equal(diagnostic.index,1);
  assert.equal(diagnostic.field,'count');
  assert.equal(diagnostic.effect,'ticket');
  assert.equal(diagnostic.affectsCompleteness,true);
});

test('reviewed guard transitions cover the applicability table without manufacturing regressions',()=>{
  const categories=['established','not-established','unknown'] as const;
  const expected=[
    ['Newly contradicted','No longer applicable','Applicability unresolved'],
    ['Newly applicable','Persisting non-applicability','Applicability unresolved'],
    ['Applicability unresolved','Applicability unresolved','Applicability unresolved']
  ];
  for (const [a,baseline] of categories.entries()) for (const [b,candidate] of categories.entries()) {
    const result=evaluateExternalComparison(input,'reviewer',(side,item)=>({...collector(side,item)!,
      conditions:{'saved-response-lost':side.revision==='reference'?baseline:candidate}}),review);
    assert.equal(result.transitions[0].transition,expected[a][b]);
    assert.equal(result.finding,a===0&&b===0?'Regression':'Unresolved comparison');
  }
});

test('equal aggregate applicability with different guarded coordinates cannot establish regression',()=>{
  const other={scenario:'before-write',repetition:1};
  const withOther=(side:typeof input.baseline)=>({...side,cases:[...side.cases,
    {...side.cases[0],...other,logicalRequest:side.cases[0].logicalRequest+'-other'}]});
  const compared={...input,baseline:withOther(input.baseline),candidate:withOther(input.candidate)};
  const result=evaluateExternalComparison(compared,'reviewer',(side,item)=>({...collector(side,item)!,
    conditions:{'saved-response-lost':(side.revision==='reference')===(item.scenario==='saved')?'established':'not-established'}}),
    {...review,requiredCases:[coordinate,other]});
  assert.equal(result.baseline.status,'Supported in tested cases');
  assert.equal(result.candidate.status,'Refuted');
  assert.equal(result.finding,'Unresolved comparison');
  assert.equal(result.transitions[0].transition,'Applicability changed across cases');
});
