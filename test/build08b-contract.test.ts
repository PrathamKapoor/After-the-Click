import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateInput, validateInput } from '../src/evaluator-contract.ts';
const context = {application:'app',run:'run',revision:'r1',effect:'receipt',request:'req',owner:'owner',collector:'ledger',boundary:1,cutoff:2};
const {boundary: _boundary, cutoff: _cutoff, ...observationScope} = context;
const observation = {...observationScope,kind:'aggregate',count:0,complete:true,terminal:true,observedAt:2};
const input = {schemaVersion:2,operation:'obligation',context,predicate:{kind:'absent'},observations:[observation]};
test('v2 validates and evaluates in a persistent process',()=>{
  assert.equal(validateInput(input).valid,true);
  assert.equal((evaluateInput(input,{trustedReadback:true}).result as {status:string}).status,'Supported in tested cases');
});
test('malformed observations report indexed field paths',()=>{
  assert.throws(()=>validateInput({...input,observations:[{...observation,complete:'yes'}]}),/observations\[0\]\.complete/);
  assert.throws(()=>validateInput({...input,observations:[{...observation,owner:42}]}),/observations\[0\]\.owner/);
});
test('v2 requires supported version and trust for evaluation',()=>{
  assert.throws(()=>validateInput({...input,schemaVersion:3}),/schemaVersion/);
  assert.throws(()=>evaluateInput(input),/authority/);
});
import { spawnSync } from 'node:child_process';
import { validateOutput } from '../src/evaluator-schema.ts';
test('validation-only rejects missing version and reports malformed rows with structured errors',()=>{
  const legacy = {...input}; delete (legacy as {schemaVersion?:number}).schemaVersion;
  assert.throws(()=>validateInput(legacy),/schemaVersion/);
  const run=spawnSync(process.execPath,['scripts/evaluate-frozen.ts','--validate-only'],{input:JSON.stringify({...input,observations:[{...observation,count:-1}]}),encoding:'utf8'});
  assert.equal(run.status,1);
  const error=JSON.parse(run.stderr);
  assert.equal(error.field,'observations[0].count'); assert.equal(error.index,0); assert.equal(error.affectsCompleteness,true);
  const ok=spawnSync(process.execPath,['scripts/evaluate-frozen.ts','--validate-only'],{input:JSON.stringify(input),encoding:'utf8'});
  assert.equal(ok.status,0,ok.stderr); validateOutput(JSON.parse(ok.stdout));
});
test('malformed count and completeness are rejected in legacy envelopes',()=>{
  for (const bad of [{...observation,count:-2},{...observation,complete:'yes'}])
    assert.throws(()=>validateInput({...input,schemaVersion:1,observations:[bad]}),/observations\[0\]/);
});

import { readFileSync } from 'node:fs';
import { validateDiagnostic } from '../src/evaluator-schema.ts';
test('strict v2 rejects irrelevant predicate arguments and nested unknown fields',()=>{
  assert.throws(()=>validateInput({...input,predicate:{kind:'absent',value:1}}),/predicate.value/);
  assert.throws(()=>validateInput({...input,observations:[{...observation,extra:true}]}),/observations\[0\]\.extra/);
});
test('comparison readback validation rejects malformed reads and output diagnostic schema rejects invalid data',()=>{
  const reviewed=JSON.parse(readFileSync('schemas/evaluator-v2/examples/reviewed-comparison.json','utf8'));
  reviewed.readbacks[0].reads[0].complete='yes';
  assert.throws(()=>validateInput(reviewed),/readbacks\[0\]\.reads\[0\]\.complete/);
  assert.throws(()=>validateDiagnostic({field:'count',code:'invalid',message:'bad',mayContinue:'yes',affectsCompleteness:true}),/mayContinue/);
  const clean=JSON.parse(readFileSync('schemas/evaluator-v2/examples/reviewed-comparison.json','utf8'));
  const result=evaluateInput(clean,{trustedReadback:true}); validateOutput(result);
  (result.result as any).baseline.clauses[0].coverage.applicable=-1;
  assert.throws(()=>validateOutput(result),/coverage.applicable/);
});

test('well-formed readbacks outside the reviewed case bindings receive indexed exclusions',()=>{
  const reviewed=JSON.parse(readFileSync('schemas/evaluator-v2/examples/reviewed-comparison.json','utf8'));
  const unbound=structuredClone(reviewed.readbacks[0]);
  unbound.revision='different-release';
  reviewed.readbacks.push(unbound);
  const {result}=evaluateInput(reviewed,{trustedReadback:true});
  assert.ok('comparisonDisposition' in result);
  assert.equal(result.finding,'No alert');
  assert.deepEqual(result.evidenceDiagnostics.filter(item=>item.code==='unmatched-readback').map(item=>
    [item.index,item.field,item.effect,item.affectsCompleteness]),[[0,'readbacks[2].reads[0]',unbound.reads[0].effect,false]]);
});
