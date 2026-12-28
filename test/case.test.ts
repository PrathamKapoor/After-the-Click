import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan, histories, checks } from '../src/case.ts';
import { caseService } from '../src/case-service.ts';

test('status needs seat and pending while identical delayed observations cannot predict jobs', () => {
  const model = histories(false);
  const current = plan(model, {}, checks, 'status');
  assert.deepEqual(current.checks.map(c => c.id), ['pending','seat']);
  assert.equal(current.cost, 4);
  const delayed = plan(model, { seat: false, job: false, pending: true }, checks, 'eventualJobs');
  assert.deepEqual(delayed.answers, [1, 2]);
  assert.equal(delayed.reason, 'Inherent ambiguity');
  assert.equal(plan(model, { pending: true }, checks, 'status').cost, 0);
  assert.equal(plan(model, { seat: true, pending: true }, checks, 'status').reason, 'Model mismatch');
  assert.equal(plan(model, {}, checks, 'status', 3).reason, 'Insufficient budget');
  assert.equal(plan(model, {}, checks.filter(c => c.id !== 'pending'), 'status').reason, 'Evidence unavailable');
  assert.deepEqual(plan(model, { pending: false }, checks.map(c => ({...c,cost:1})), 'status').checks.map(c=>c.id),['job']);
  const statusReadings = [
    [{seat:true,pending:false},'Seat saved'],
    [{seat:false,pending:false},'Closed without writing'],
    [{seat:false,pending:true},'Still running']
  ] as const;
  for (const [readings,answer] of statusReadings) {
    assert.deepEqual(plan(model,readings,checks,'status').answers,[answer]);
  }
});
test('an unavailable provider reading preserves uncertainty and charges once', t => {
  const dir = mkdtempSync(join(tmpdir(),'click-lookup-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  let calls = 0;
  const service = caseService(dir,()=>20,() => { calls++; throw new Error('private provider detail'); });
  const student = {account:'student',role:'student'};
  const support = {account:'reviewer',role:'support'};
  const {ref} = service.create(student);
  const request = {case:ref,question:'status',check:'pending',cutoff:20,key:'replay'};
  const result = service.check(request,support);
  assert.ok('observations' in result);
  assert.equal(result.observations?.[0].value,undefined);
  assert.equal(result.observations?.[0].state,'Unavailable');
  assert.equal(result.plan?.reason,'Evidence unavailable');
  assert.equal(result.alternatives?.length,3);
  assert.deepEqual(service.check(request,support),result);
  assert.equal(calls,1);
  assert.doesNotMatch(JSON.stringify(result),/private provider detail/);
});
