import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { manifests } from '../src/contracts.ts';
import { RegistrationRun } from '../src/fixture.ts';

// Load the same native ESM module served to the browser.
const modulePath = '../public/alignment.js';
const { matchRuns, alignEvents, firstDivergence } = await import(modulePath);

test('scenario coordinates align shuffled repeats, inputs and schedules without using run IDs', () => {
  const run = (id: string, repetition: number, inputKey = 'class-one', schedule = 'saved', workflow = 'workshop') =>
    ({ id, workflow, schedule, repetition, inputKey });
  const left = [run('base-1', 1), run('base-2', 2), run('base-closed', 1, 'class-one', 'closed'), run('base-input', 1, 'class-two')];
  const right = [run('next-closed', 1, 'class-one', 'closed'), run('next-input', 1, 'class-two'), run('next-2', 2),
    run('next-1', 1), run('equipment', 1, 'class-one', 'saved', 'equipment')];
  assert.deepEqual(matchRuns(left, right).map(({ left, right, status }: {
    left: { id: string } | null; right: { id: string } | null; status: string;
  }) => [left?.id, right?.id, status]), [
    ['base-1', 'next-1', 'matched'], ['base-2', 'next-2', 'matched'], ['base-closed', 'next-closed', 'matched'],
    ['base-input', 'next-input', 'matched'], [undefined, 'equipment', 'candidate-only']
  ]);
});

test('legacy singleton is provisional and unlabelled repeated runs remain unpaired', () => {
  const old = [{ id: 'left-saved', schedule: 'saved' }, { id: 'left-1', schedule: 'closed' }, { id: 'left-2', schedule: 'closed' }];
  const current = [{ id: 'candidate-2', workflow: 'workshop', schedule: 'closed', repetition: 2 },
    { id: 'candidate-saved', workflow: 'workshop', schedule: 'saved', repetition: 1 },
    { id: 'candidate-1', workflow: 'workshop', schedule: 'closed', repetition: 1 }];
  const pairs = matchRuns(old, current);
  assert.equal(pairs[0].status, 'legacy');
  assert.equal(pairs[0].right.id, 'candidate-saved');
  assert.equal(pairs.length, 5);
  assert.ok(pairs.slice(1).every((pair: { status: string }) => pair.status === 'ambiguous'));
});

test('saved-response loss aligns a committed and reused job by the retry effect slot', t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-alignment-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const releases = ['A', 'B'].map(build => {
    const run = new RegistrationRun(dir, manifests.find(manifest => manifest.build === build)!, 'saved', 'owner');
    run.submit('owner', 'same-request', 'workshop');
    run.submit('owner', 'same-request', 'workshop');
    return run.evidence();
  });
  const instrumentation = { ...releases[1].trace[1], id: 'added-observation', component: 'telemetry', operation: 'Trace sampled' };
  const candidate = [...releases[1].trace];
  candidate.splice(2, 0, instrumentation);
  const [reorderedWrite] = candidate.splice(5, 1);
  candidate.splice(4, 0, reorderedWrite);
  const aligned = alignEvents(releases[0].trace, candidate);
  const first = aligned[firstDivergence(aligned)];
  assert.equal(first.kind, 'effect');
  assert.equal(first.left.attempt, 2);
  assert.equal(first.left.component, 'job');
  assert.equal(first.left.operation, 'Reused durable record');
  assert.equal(first.right.operation, 'Committed');
  assert.equal(aligned.find((row: { right?: { id: string } }) => row.right?.id === instrumentation.id).kind, 'instrumentation');
  assert.equal(firstDivergence(aligned, { effects: ['booking'] }), undefined);
  assert.equal(firstDivergence(aligned, { effects: ['job'] }), firstDivergence(aligned));
  assert.equal(firstDivergence(alignEvents(releases[0].trace, releases[0].trace)), undefined);
});

test('gaps and duplicated observations remain uncertain while paired HTTP outcomes can diverge', () => {
  const baseline = [
    { id: 'first', attempt: 1, component: 'portal', operation: 'HTTP 504 · Request timed out' },
    { id: 'record', attempt: 2, component: 'booking', operation: 'Committed', record: 'actual-write' },
    { id: 'second', attempt: 2, component: 'portal', operation: 'HTTP 200 · Request processed' }
  ];
  const candidate = [baseline[0], { ...baseline[1], id: 'duplicate-one' }, { ...baseline[1], id: 'duplicate-two' },
    { ...baseline[2], operation: 'HTTP 503 · Temporarily unavailable' }];
  const aligned = alignEvents(baseline, candidate);
  const difference = aligned[firstDivergence(aligned)];
  assert.equal(difference.kind, 'outcome');
  assert.equal(difference.left.attempt, 2);
  assert.equal(aligned.filter((row: { ambiguous: boolean }) => row.ambiguous).length, 3);
  assert.equal(firstDivergence(alignEvents(baseline, [baseline[0], baseline[2]])), undefined);
});
