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

test('one managed SQLite record identity cannot support two effects in the same run', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-record-scope-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const manifest of [build, manifests.find(m => m.workflow === 'workshop' && m.build === 'C')!]) {
    const evidence = run(dir, 'closed', 1, manifest);
    const booking = evidence.records.find(record => record.effect === 'booking')!;
    const job = evidence.records.find(record => record.effect === 'job')!;
    assert.equal(evaluate(claim(['closed']), manifest, [evidence], 1).status, 'Supported in tested cases');

    const forged: RunEvidence = {
      ...evidence,
      records: evidence.records.map(record => record.id === job.id ? { ...record, id: booking.id } : record),
      trace: evidence.trace.map(event => event.record === job.id ? { ...event, record: booking.id } : event),
      ledgerReads: evidence.ledgerReads.map(read => ({ ...read, recordIds: [booking.id] }))
    };
    const result = evaluate(claim(['closed']), manifest, [forged], 1);
    assert.equal(result.status, 'Unresolved', manifest.build);
    assert.ok(result.clauses.every(clause => clause.tested === 0 && clause.witnesses.length === 0));
    assert.deepEqual(result.evidenceDiagnostics.map(({ effect, field }) => ({ effect, field })),
      [{ effect: 'booking', field: 'records' }, { effect: 'job', field: 'records' }]);
    const fullClaim = claim(['closed']);
    const bookingOnly = { ...fullClaim, clauses: [fullClaim.clauses[0]] };
    assert.equal(evaluate(bookingOnly, manifest, [forged], 1).status, 'Unresolved');
  }
});

test('the same record ID can identify records in distinct managed run ledgers', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-record-namespace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = run(dir, 'saved', 1);
  const second = run(dir, 'saved', 2);
  const localIds = new Map(second.records.map(record => [
    record.id, first.records.find(row => row.effect === record.effect)!.id
  ]));
  const rebound = {
    ...second,
    records: second.records.map(record => ({ ...record, id: localIds.get(record.id)! })),
    trace: second.trace.map(event => ({ ...event, record: event.record ? localIds.get(event.record) : undefined }))
  };
  const result = evaluate(claim(['saved']), build, [first, rebound], 2);
  assert.equal(result.status, 'Supported in tested cases');
  assert.ok(result.clauses.every(clause => clause.tested === 2));
});

test('managed records must agree with their trace and count data', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-record-binding-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const evidence = run(dir, 'saved', 1, build);
  const job = evidence.records.find(record => record.effect === 'job')!;
  const booking = evidence.records.find(record => record.effect === 'booking')!;
  const scenarios: { name: string; field: string; altered: RunEvidence }[] = [
    { name: 'detached trace identity', field: 'trace', altered: {
      ...evidence, records: evidence.records.map(record => record === job ? { ...record, id: 'unlinked-job' } : record),
      ledgerReads: evidence.ledgerReads.map(read => read.effect === 'job' ? { ...read, recordIds: ['unlinked-job'] } : read)
    }},
    { name: 'missing trace record reference', field: 'trace', altered: {
      ...evidence, trace: evidence.trace.map(event => event.record === job.id ? { ...event, record: undefined } : event)
    }},
    { name: 'trace record attached to a portal action', field: 'trace', altered: {
      ...evidence, trace: evidence.trace.map(event => event.record === job.id ? { ...event, operation: 'HTTP 200 · Request processed' } : event)
    }},
    { name: 'record assigned to the reuse attempt', field: 'trace', altered: {
      ...evidence, records: evidence.records.map(record => record === job ? { ...record, attempt: 2 } : record)
    }},
    { name: 'empty readback contradicts a traced write', field: 'trace', altered: {
      ...evidence, records: evidence.records.filter(record => record !== job), counts: { ...evidence.counts, job: 0 },
      ledgerReads: evidence.ledgerReads.map(read => read.effect === 'job' ? { ...read, count: 0, recordIds: [] } : read)
    }},
    { name: 'count summary inconsistent with durable rows', field: 'counts', altered: {
      ...evidence, counts: { ...evidence.counts, job: 2 }
    }},
    { name: 'explicit null readback record IDs', field: 'records', altered: {
      ...evidence, ledgerReads: evidence.ledgerReads.map(read => read.effect === 'job' ?
        { ...read, recordIds: null as unknown as string[] } : read)
    }},
    { name: 'readback assigned a record from another effect', field: 'records', altered: {
      ...evidence, ledgerReads: evidence.ledgerReads.map(read => read.effect === 'job' ?
        { ...read, recordIds: [booking.id] } : read)
    }}
  ];
  for (const { name, field, altered } of scenarios) {
    await t.test(name, () => {
      const result = evaluate(claim(['saved']), build, [altered], 1);
      assert.deepEqual(result.clauses.map(clause => [clause.status, clause.tested]),
        [['Supported in tested cases', 1], ['Unresolved', 0]]);
      assert.ok(result.evidenceDiagnostics.some(diagnostic => diagnostic.effect === 'job' &&
        diagnostic.field === field && diagnostic.affectsCompleteness));
    });
  }
});

test('a malformed managed record does not discard an independently bound contradiction', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-record-independent-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const evidence = run(dir, 'saved', 1, counterexample);
  const altered = { ...evidence, counts: { ...evidence.counts, booking: 2 } };
  const result = evaluate(claim(['saved']), counterexample, [altered], 1);
  const [booking, job] = result.clauses;
  assert.equal(result.status, 'Refuted');
  assert.deepEqual([booking.status, booking.tested], ['Unresolved', 0]);
  assert.deepEqual([job.status, job.tested], ['Refuted', 1]);
  assert.deepEqual(job.recordWitnesses, [{
    runId: evidence.id, records: evidence.records.filter(record => record.effect === 'job').map(record => record.id).sort()
  }]);
});
