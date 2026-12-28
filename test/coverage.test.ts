import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { guidance, manifests, schedules } from '../src/contracts.ts';
import type { Claim, Schedule } from '../src/contracts.ts';
import { classify, evaluate } from '../src/evaluate.ts';
import { RegistrationRun } from '../src/fixture.ts';

const oracle: Record<string, number[][]> = {
  A: [[1,1],[1,1],[1,1],[1,1]], B: [[1,2],[1,1],[1,2],[1,1]], C: [[2,2],[1,1],[2,2],[1,1]]
};
function run(dir: string, manifest: typeof manifests[number], schedule: Schedule, index: number) {
  let now = 0;
  const fixture = new RegistrationRun(dir, manifest, schedule, 'owner', () => now++);
  assert.equal(fixture.submit('owner', 'key', 'intent').status, 504);
  assert.equal(fixture.evidence().terminal, false);
  assert.throws(() => fixture.submit('wrong owner', 'key', 'intent'));
  assert.throws(() => fixture.submit('owner', 'key', 'changed'));
  assert.equal(fixture.submit('owner', 'key', 'intent').status, 200);
  assert.throws(() => fixture.submit('owner', 'key', 'intent'));
  const db = new DatabaseSync(fixture.file, { readOnly: true });
  try {
    const cells = manifest.effects.map(effect => Number(db.prepare('SELECT COUNT(DISTINCT id) AS n FROM effects WHERE effect=?').get(effect.id)!.n));
    assert.deepEqual(cells, oracle[manifest.build][index]);
  } finally { db.close(); }
  const evidence = fixture.evidence();
  if (schedule.startsWith('late')) {
    const events = evidence.trace;
    assert.ok(events.findIndex(e => e.operation.includes('HTTP 200')) < events.findIndex(e => e.operation.includes('Barrier resumed')));
  }
  return evidence;
}
test('36 disposable ledgers match the independent matrix and opaque release comparison', t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-suite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const started = performance.now();
  const workshop = manifests.filter(m => m.workflow === 'workshop');
  const suite = workshop.map(manifest => schedules.flatMap((schedule, i) =>
    Array.from({ length: 3 }, (_, index) => ({...run(dir, manifest, schedule, i), repetition:index+1}))));
  const elapsed = performance.now() - started;
  assert.equal(new Set(suite.flat().map(r => r.id)).size, 36);
  assert.deepEqual(suite.map(runs => ['booking', 'job'].map(effect => runs.filter(r => r.counts[effect] > 1).length)), [[0,0],[0,6],[6,6]]);
  const claim: Claim = { ...guidance('workshop'), id: 'claim', reviewer: 'test', confirmedAt: 0, workflow: 'workshop', requiredSchedules: [...schedules] };
  const [a,b,c] = suite.map((runs,i) => evaluate(claim, { ...workshop[i], build: 'opaque-' + i }, [...runs].reverse(), 3));
  assert.equal(classify(a.status,b.status), 'Regression');
  assert.equal(classify(a.status,c.status), 'Regression');
  assert.equal(classify(b.status,a.status), 'Possible fix in tested cases');
  assert.equal(classify(b.status,c.status), 'Existing defect');
  assert.equal(classify(a.status,a.status), 'No alert');
  assert.equal(b.runs.find(r => b.clauses[1].witnesses[0] === r.id)?.schedule, 'saved');
  const narrow = { ...claim, clauses: [claim.clauses[0]] };
  assert.equal(evaluate(narrow, workshop[1], suite[1], 3).status, 'Supported in tested cases');
  assert.equal(evaluate(narrow, workshop[2], suite[2], 3).status, 'Refuted');
  const incomplete = evaluate(claim, workshop[0], suite[0].slice(1), 3);
  assert.equal(incomplete.status, 'Unresolved');
  assert.equal(classify(incomplete.status,b.status), 'Unresolved comparison');
  assert.deepEqual(run(dir, workshop[1], 'saved', 0).counts, suite[1][0].counts);
  t.diagnostic('Fresh suite including independent SQL readback: ' + elapsed.toFixed(1) + ' ms');
});
