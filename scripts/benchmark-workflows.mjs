import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { guidance, manifests } from '../src/contracts.ts';
import { compareObligations, evaluate } from '../src/evaluate.ts';
import { RegistrationRun } from '../src/fixture.ts';
import { LibraryReservation } from '../src/library/lending.ts';
import { libraryClaim, libraryManifests } from '../src/library/workflow.ts';

const seed = 0x10ac2026;
const schedules = ['saved', 'closed', 'late_save', 'late_stop'];
const treatments = ['complete', 'withheld', 'inconsistent'];
const workflows = [
  { id: 'workshop', builds: ['A', 'B'], effects: ['booking', 'job'] },
  { id: 'equipment', builds: ['K', 'R'], effects: ['hold', 'pickup'] },
  { id: 'library-reservation', builds: ['Library-L1', 'Library-L2'], effects: ['reservation', 'pickup'] }
];
const cases = workflows.flatMap(workflow => schedules.flatMap(schedule => [false, true].flatMap(injection =>
  treatments.map(treatment => ({ workflow, schedule, injection, treatment })))));

let shuffleState = seed;
for (let i = cases.length - 1; i > 0; i--) {
  shuffleState = (Math.imul(shuffleState, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((shuffleState / 0x1_0000_0000) * (i + 1));
  [cases[i], cases[j]] = [cases[j], cases[i]];
}

function startPair(directory, { workflow, schedule, injection }) {
  const library = workflow.id === 'library-reservation';
  return [workflow.builds[0], workflow.builds[Number(injection)]].map(build => {
    const manifest = (library ? libraryManifests : manifests).find(m => m.workflow === workflow.id && m.build === build);
    assert.ok(manifest, build);
    let tick = 0;
    const clock = () => ++tick;
    if (library) {
      const run = new LibraryReservation(directory, manifest, schedule, clock);
      const submit = () => run.submit('demo-book', 'research-key');
      return { manifest, fixture: run, path: run.ledger, responses: [submit(), submit()] };
    }
    const run = new RegistrationRun(directory, manifest, schedule, 'research-owner', clock);
    const submit = () => run.submit('research-owner', 'research-key', 'synthetic-payload');
    return { manifest, fixture: run, path: run.file, responses: [submit(), submit()] };
  });
}

// The reference scanner derives its verdict directly from raw SQLite rows.
function scan(pair, workflow) {
  const rows = pair.map(item => {
    const db = new DatabaseSync(item.path, { readOnly: true });
    try {
      if (workflow.id === 'library-reservation') {
        const reservations = db.prepare('SELECT * FROM reservations').all();
        const notices = db.prepare('SELECT * FROM pickup_queue').all();
        assert.equal(new Set(reservations.map(row => row.intent)).size, 1);
        assert.ok(notices.every(row => reservations.some(booking => booking.id === row.reservation_id)));
        return [...reservations.map(row => ({ ...row, effect: 'reservation' })),
          ...notices.map(row => ({ ...row, effect: 'pickup' }))];
      }
      const records = db.prepare('SELECT * FROM effects').all();
      assert.ok(records.every(row => row.logical_id === item.fixture.id));
      return records;
    } finally {
      db.close();
    }
  });
  const breaches = rows.map(records => {
    const [primary, secondary] = workflow.effects.map(effect => records.filter(record => record.effect === effect).length);
    return [primary !== 1, secondary > 1];
  });
  const [baseline, candidate] = breaches;
  return { outcome: candidate.some((breach, i) => breach && !baseline[i]) ? 'alert' : 'clear',
    durableRows: rows.flat().length, inputBytes: Buffer.byteLength(JSON.stringify(rows)) };
}

function predicateScan(pair, scenario) {
  const { workflow, schedule, treatment } = scenario;
  const baseClaim = workflow.id === 'library-reservation' ? libraryClaim : guidance(workflow.id);
  const claim = { ...baseClaim, id: 'build10-study', reviewer: 'local-benchmark', workflow: workflow.id,
    confirmedAt: 0, requiredSchedules: [schedule] };
  const inputs = pair.map(item => {
    const run = item.fixture.evidence();
    if (treatment === 'withheld') return { ...run, records: [], counts: {}, readEffects: [], ledgerReads: [] };
    if (treatment === 'inconsistent') return {
      ...run,
      ledgerReads: run.ledgerReads.map(read => read.effect === workflow.effects[1] ? { ...read, count: read.count + 1 } : read)
    };
    return run;
  });
  const statuses = pair.map(({ manifest }, i) => evaluate(claim, manifest, [inputs[i]], 1).clauses.map(clause => ({
    id: clause.effect, status: clause.status, version: claim.revision
  })));
  const { finding } = compareObligations(...statuses);
  const outcomes = { Regression: 'alert', 'Unresolved comparison': 'abstain', 'No alert': 'clear' };
  return { outcome: outcomes[finding] ?? 'unexpected',
    durableRows: inputs.reduce((total, input) => total + input.records.length, 0),
    inputBytes: Buffer.byteLength(JSON.stringify(inputs)), finding };
}

function statusOnly(pair) {
  const codes = pair.map(item => item.responses.map(response => response.status));
  assert.ok(codes.every(track => track[0] === 504 && track[1] === 200));
  const outcome = codes[0][1] === 200 && codes[1][1] !== 200 ? 'alert' : 'clear';
  return { outcome, durableRows: 0, inputBytes: Buffer.byteLength(JSON.stringify(codes)) };
}

function measured(method) {
  const start = performance.now();
  const result = method();
  const elapsedMs = performance.now() - start;
  return { ...result, elapsedMs };
}

const results = cases.map(scenario => {
  const directory = mkdtempSync(join(tmpdir(), 'atc-build10-'));
  try {
    const pair = startPair(directory, scenario);
    // Collect both scored method outputs before joining independent SQL truth.
    const scoped = measured(() => predicateScan(pair, scenario));
    const httpOnly = measured(() => statusOnly(pair));
    const fullScan = measured(() => scan(pair, scenario.workflow));
    return { ...scenario, workflow: scenario.workflow.id, truth: fullScan.outcome, scoped, httpOnly, fullScan };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const complete = results.filter(row => row.treatment === 'complete');
const positives = complete.filter(row => row.truth === 'alert');
const negatives = complete.filter(row => row.truth === 'clear');
const score = method => ({
  detected: positives.filter(row => row[method].outcome === 'alert').length, positives: positives.length,
  falseAlerts: negatives.filter(row => row[method].outcome === 'alert').length, negatives: negatives.length,
  decisive: complete.filter(row => ['alert', 'clear'].includes(row[method].outcome)).length, complete: complete.length,
  withheldAbstentions: results.filter(row => row.treatment === 'withheld' && row[method].outcome === 'abstain').length,
  inconsistentAbstentions: results.filter(row => row.treatment === 'inconsistent' && row[method].outcome === 'abstain').length
});

function cost(method, metric) {
  const values = complete.map(row => row[method][metric]).sort((a, b) => a - b);
  const middle = values.length / 2;
  return { p50: (values[middle - 1] + values[middle]) / 2, p95: values[Math.ceil(values.length * 0.95) - 1],
    total: values.reduce((sum, value) => sum + value, 0) };
}

const methods = ['scoped', 'httpOnly', 'fullScan'];
const metrics = Object.fromEntries(methods.map(method => [method, {
  score: score(method), costs: Object.fromEntries(['elapsedMs', 'durableRows', 'inputBytes'].map(metric => [metric, cost(method, metric)]))
}]));
const failures = results.filter(row => row.scoped.outcome !== (row.treatment === 'complete' ? row.truth : 'abstain'));
console.log(JSON.stringify({
  gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version, platform: process.platform, seed, scenarioUnits: complete.length,
  treatments: Object.fromEntries(treatments.map(treatment => [treatment, results.filter(row => row.treatment === treatment).length])),
  disposableLedgers: 2 * results.length, metrics, failures, results
}, null, 2));
assert.equal(results.length, 72);
assert.equal(positives.length, 6);
assert.equal(negatives.length, 18);
assert.deepEqual(failures, []);
