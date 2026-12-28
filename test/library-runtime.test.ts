import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { schedules } from '../src/contracts.ts';
import { classify, evaluate } from '../src/evaluate.ts';
import { classify as historicalClassify, evaluate as historicalEvaluate } from '../src/historical/evaluate-v1.ts';
import type { RunEvidence } from '../src/fixture.ts';
import { createLibraryApp } from '../src/library/http.ts';
import { libraryClaim, libraryManifests } from '../src/library/workflow.ts';

const oracleBytes = readFileSync(new URL('../fixtures/library-runtime/outcome-oracle.json', import.meta.url));
const oracle = JSON.parse(oracleBytes.toString('utf8'));
const expectedAttempts = { first: 504, retry: 200 };
const repeats = 3;

function sqlRead(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const reservations = db.prepare('SELECT COUNT(*) AS total FROM reservations').get()!.total;
    const pickupNotices = db.prepare('SELECT COUNT(*) AS total FROM pickup_queue').get()!.total;
    const availableCopies = db.prepare('SELECT available FROM inventory WHERE item=?').get('demo-book')!.available;
    const dangling = db.prepare('SELECT COUNT(*) AS total FROM pickup_queue q LEFT JOIN reservations r ON q.reservation_id=r.id WHERE r.id IS NULL')
      .get()!.total;
    assert.equal(dangling, 0);
    return { reservations, pickupNotices, availableCopies };
  } finally { db.close(); }
}

test('library runtime compares historical and current evaluators against independent SQL readback', async t => {
  const start = performance.now();
  const dir = mkdtempSync(join(tmpdir(), 'click-library-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const historicalHash = createHash('sha256')
    .update(readFileSync(new URL('../src/historical/evaluate-v1.ts', import.meta.url))).digest('hex');
  assert.equal(historicalHash, oracle.evaluatorSha256, 'historical evaluator snapshot must remain byte-identical');
  const evaluatorHash = createHash('sha256')
    .update(readFileSync(new URL('../src/evaluate.ts', import.meta.url))).digest('hex');
  const ledgers = new Set<string>();
  const releases = [];
  const historicalReleases = [];
  const observations = [];
  for (const manifest of libraryManifests) {
    const runs: RunEvidence[] = [];
    for (const schedule of schedules) for (let repeat = 0; repeat < repeats; repeat++) {
      let tick = 0;
      const app = createLibraryApp(dir, manifest, schedule, () => ++tick);
      try {
        const url = await app.listen();
        const submit = (item = 'demo-book', key = 'same-intent') => fetch(url + '/reservations', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ item, key })
        });
        const first = await submit();
        assert.equal(first.status, expectedAttempts.first);
        await first.json();
        const preliminary = app.evidence();
        assert.equal(preliminary.terminal, false);
        assert.equal(evaluate({ ...libraryClaim, requiredSchedules: [schedule] }, manifest, [preliminary], 1).status, 'Unresolved');
        const altered = await submit('demo-book', 'altered-intent');
        assert.equal(altered.status, 409);
        await altered.json();
        const retry = await submit();
        assert.equal(retry.status, expectedAttempts.retry);
        assert.equal((await retry.json()).message, 'Reservation processed');
        const third = await submit();
        assert.equal(third.status, 409);
        await third.json();
        const evidence = app.evidence();
        assert.equal(evidence.terminal, true);
        assert.equal(evidence.delivery, 'Unknown');
        const expected = oracle.expected[manifest.build][schedule];
        const { initial, ...expectedCounts } = expected;
        const actualCounts = sqlRead(app.ledger);
        assert.deepEqual(actualCounts, expectedCounts);
        assert.deepEqual(evidence.counts, { reservation: expectedCounts.reservations, pickup: expectedCounts.pickupNotices });
        assert.ok(evidence.trace.some(event => event.attempt === 1 && event.operation ===
          (initial === 'committed' ? 'Attempt committed' : 'Attempt stopped before writes')));
        if (schedule.startsWith('late')) {
          const timeout = evidence.trace.find(event => event.attempt === 1 && event.operation === 'Receipt timed out')!;
          const retryTerminal = evidence.trace.find(event => event.attempt === 2 && event.operation === 'Attempt committed')!;
          const resumed = evidence.trace.find(event => event.operation === 'Reservation resumed')!;
          assert.ok(timeout.observedAt < retryTerminal.observedAt && retryTerminal.observedAt < resumed.observedAt);
        }
        assert.equal(ledgers.has(app.ledger), false);
        ledgers.add(app.ledger);
        runs.push({...evidence,repetition:repeat+1});
        const aliases = new Map(evidence.records.map((record,index) => [record.id, 'record-' + (index + 1)]));
        observations.push({
          build: manifest.build, schedule, repeat: repeat+1, expected, actual: actualCounts,
          delivery: evidence.delivery, first: first.status, retry: retry.status, terminal: evidence.terminal,
          lifecycle: evidence.trace.map(event => ({ id: event.id, parent: event.parent, attempt: event.attempt, component: event.component,
            operation: event.operation, observedTick: event.observedAt, record: event.record ? aliases.get(event.record) : undefined }))
        });
      } finally { await app.close(); }
    }
    const result = evaluate(libraryClaim, manifest, runs, repeats);
    const historicalResult = historicalEvaluate(libraryClaim, manifest, runs, repeats);
    assert.equal(result.status, oracle.releaseFindings[manifest.build]);
    assert.equal(historicalResult.status, oracle.releaseFindings[manifest.build]);
    assert.deepEqual(historicalResult.clauses.map(({effect,status}) => ({effect,status})),
      result.clauses.map(({effect,status}) => ({effect,status})));
    releases.push(result);
    historicalReleases.push(historicalResult);
  }
  assert.equal(ledgers.size, 24);
  assert.equal(classify(releases[0].status, releases[1].status), oracle.comparison);
  assert.equal(historicalClassify(historicalReleases[0].status, historicalReleases[1].status), oracle.comparison);
  assert.deepEqual(releases[1].clauses.filter(clause => clause.status === 'Refuted').map(clause => clause.text), [oracle.contradictedClause]);
  assert.equal(releases[1].clauses.find(clause => clause.effect === 'pickup')?.witnesses.length, 6);
  if (process.env.BUILD03_LIBRARY_EVIDENCE === '1') {
    const artifact = {
      version: 1, measuredAt: new Date().toISOString(), elapsedMs: performance.now() - start,
      scope: oracle.scope, repetitions: repeats, executionCount: ledgers.size, evaluatorSha256: evaluatorHash, historicalEvaluatorSha256: historicalHash,
      oracleSha256: createHash('sha256').update(oracleBytes).digest('hex'),
      comparison: classify(releases[0].status,releases[1].status),
      verdicts: releases.map(result => ({
        build: result.build, status: result.status,
        clauses: result.clauses.map(clause => ({ text: clause.text, status: clause.status, tested: clause.tested,
          required: clause.required, witnesses: clause.witnesses.length }))
      })),
      observations
    };
    writeFileSync(new URL('../docs/evidence/build07a/library-runtime-current.json', import.meta.url), JSON.stringify(artifact,null,2) + '\n');
  }
});

test('a rejected library request leaves the stock, reservations and pickup queue untouched', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-library-input-'));
  let time = 0;
  const app = createLibraryApp(dir, libraryManifests[0], 'late_save', () => time);
  t.after(async () => { await app.close(); rmSync(dir,{recursive:true,force:true}); });
  const url = await app.listen();
  const submit = (data: string) => fetch(url + '/reservations', { method: 'POST', body: data });
  const marker = 'synthetic-private-library-marker';
  await expectStatus(submit('{'), 400);
  await expectStatus(submit(JSON.stringify({ item: marker, key: marker })), 404);
  const original = JSON.stringify({ item: 'demo-book', key: marker });
  await expectStatus(submit(original), 504);
  await expectStatus(submit(JSON.stringify({ item: 'other-book', key: marker })), 409);
  time = libraryManifests[0].retryWindow + 1;
  await expectStatus(submit(original), 409);
  assert.deepEqual(sqlRead(app.ledger), { reservations: 0, pickupNotices: 0, availableCopies: 2 });
  assert.equal(app.evidence().terminal, false);
  assert.doesNotMatch(JSON.stringify(app.evidence()), new RegExp(marker));
  async function expectStatus(pending: Promise<Response>, status: number) {
    const response = await pending;
    assert.equal(response.status,status);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.doesNotMatch(await response.text(),new RegExp(marker));
  }
});
