import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, guidance, manifests } from '../src/contracts.ts';
import type { Claim, Schedule } from '../src/contracts.ts';
import { evaluate } from '../src/evaluate.ts';
import { RegistrationRun } from '../src/fixture.ts';
import type { RunEvidence } from '../src/fixture.ts';

const build = manifests.find(m => m.workflow === 'workshop' && m.build === 'A')!;
const counterexample = manifests.find(m => m.workflow === 'workshop' && m.build === 'B')!;
function claim(requiredSchedules: Schedule[]): Claim {
  return { ...guidance('workshop'), id:'coverage-test', reviewer:'test', workflow:'workshop', confirmedAt:0, requiredSchedules };
}
function run(dir: string, schedule: Schedule, repetition: number, manifest = build): RunEvidence {
  let tick = 1;
  const fixture = new RegistrationRun(dir, manifest, schedule, 'owner', () => tick++);
  fixture.submit('owner', 'request', 'workshop');
  fixture.submit('owner', 'request', 'workshop');
  return { ...fixture.evidence(), repetition, inputKey: digest({ workflow: manifest.workflow, action: manifest.action }) };
}

test('distinct run IDs with duplicate repetition coordinates never satisfy coverage', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-coverage-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const runs = [1,1,1].map(r => run(dir,'saved',r));
  assert.equal(new Set(runs.map(r => r.id)).size,3);
  const result = evaluate(claim(['saved']),build,runs,3);
  assert.equal(result.status,'Unresolved');
  assert.ok(result.clauses.every(c=>c.tested === 0 && c.required === 3));
  assert.ok(result.evidenceDiagnostics.some(d=>d.code==='duplicate-coordinate'));
});

test('one repeated evidence identity cannot inflate valid coordinate counts', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-coverage-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const first = run(dir,'saved',1), second = run(dir,'saved',2);
  const result = evaluate(claim(['saved']),build,[first,second,{...first,repetition:3}],3);
  assert.equal(result.status,'Unresolved');
  assert.ok(result.clauses.every(c=>c.tested === 1 && c.required === 3));
  assert.ok(result.evidenceDiagnostics.some(d=>d.code==='duplicate-run-id'));
});

test('out-of-range, missing, invalid scope and mismatched input never count', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-coverage-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const valid = run(dir,'saved',1);
  for (const bad of [
    {...run(dir,'saved',2), repetition:undefined},
    {...run(dir,'saved',2), repetition:0},
    {...run(dir,'saved',2), repetition:3},
    {...run(dir,'closed',2)},
    {...run(dir,'saved',2), id:''},
    {...run(dir,'saved',2), revision:'wrong-revision'},
    {...run(dir,'saved',2), inputKey:'incorrect-input'},
    {...run(dir,'saved',2), terminal:false},
  ]) {
    const result = evaluate(claim(['saved']),build,[valid,bad],2);
    assert.equal(result.status,'Unresolved',JSON.stringify({repetition:bad.repetition,schedule:bad.schedule,id:bad.id,revision:bad.revision,inputKey:bad.inputKey,terminal:bad.terminal}));
    assert.ok(result.clauses.every(c=>c.tested===1 && c.required===2));
  }
});

test('terminal markers require distinct attempt identity and valid bound sequence', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-coverage-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const valid = run(dir,'saved',1);
  for (const trace of [
    valid.trace.map(e => e.operation==='Attempt committed'&&e.attempt===2 ? {...e,attemptId:valid.id+':1'} : e),
    valid.trace.filter(e => !(e.operation==='Attempt committed'&&e.attempt===1)),
    [...valid.trace,...valid.trace.filter(e=>e.operation==='Attempt committed'&&e.attempt===2)],
    valid.trace.map(e => e.operation==='Attempt committed'&&e.attempt===2 ? {...e,observedAt:valid.cutoff+1} : e)
  ]) {
    const result = evaluate(claim(['saved']),build,[{...valid,trace}],1);
    assert.equal(result.status,'Unresolved');
    assert.ok(result.clauses.every(c=>c.tested===0));
  }
});

test('exact coordinate matrix is invariant to ordering; independent valid counterexample refutes partial coverage', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-coverage-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const scope = claim(['saved','closed']);
  const complete = scope.requiredSchedules.flatMap(s=>[1,2].map(i=>run(dir,s,i)));
  for (const order of [complete,[...complete].reverse(),[complete[2],complete[0],complete[3],complete[1]]]) {
    const result=evaluate(scope,build,order,2);
    assert.equal(result.status,'Supported in tested cases');
    assert.ok(result.clauses.every(c=>c.tested===4&&c.required===4));
  }
  const valid=run(dir,'saved',1,counterexample);
  const partial=evaluate(scope,counterexample,[valid,run(dir,'closed',2,counterexample)],2);
  assert.equal(partial.status,'Refuted');
  assert.deepEqual(partial.clauses.map(c=>c.status),['Unresolved','Refuted']);
  assert.equal(partial.clauses[1].tested,2);
  assert.deepEqual(partial.clauses[1].witnesses,[valid.id]);
});
