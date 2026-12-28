import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateExternalComparison } from '../src/external-comparisons.ts';
import type { ReviewedExternalObligations, TrustedExternalReadback } from '../src/external-comparisons.ts';
import { evaluateObligation } from '../src/obligations.ts';
import type { EvidenceContext, Observation } from '../src/obligations.ts';

const entry = fileURLToPath(new URL('../scripts/evaluate-frozen.ts', import.meta.url));
const trusted = '--trusted-readback';
const run = (input: string, ...args: string[]) =>
  spawnSync(process.execPath, [entry, ...args], { input, encoding: 'utf8' });

function invoke(input: object, ...args: string[]) {
  const result = run(JSON.stringify(input), ...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

const predicate = { kind: 'absent' } as const;
const context: EvidenceContext = {
  application: 'example', run: 'run-1', revision: 'r1', effect: 'receipt', request: 'req-1',
  owner: 'owner-1', collector: 'ledger', boundary: 12, cutoff: 20
};
const aggregate: Observation = { ...context, kind: 'aggregate', count: 0, complete: true, terminal: false, observedAt: 14 };
const obligation = { schemaVersion: 1, operation: 'obligation', predicate, context, observations: [aggregate] };

test('obligation mode delegates current and terminal completeness to the same predicate engine', () => {
  const current = { ...context, boundaryKind: 'current' } as const;
  const result = invoke({ ...obligation, context: current }, trusted);
  assert.equal(result.authority, 'operator-supplied readback');
  assert.equal(result.result.status, 'Supported in tested cases');
  assert.deepEqual(result.result, evaluateObligation(predicate, current, [aggregate]));
  const terminal = { ...context, boundaryKind: 'terminal' } as const;
  const late = { ...aggregate, observedAt: 21, terminal: true };
  const observations = [aggregate, late, { ...aggregate, owner: 'other', terminal: true }];
  const terminalResult = invoke({ ...obligation, context: terminal, observations }, trusted).result;
  assert.equal(terminalResult.status, 'Unresolved');
  assert.deepEqual(terminalResult, JSON.parse(JSON.stringify(evaluateObligation(predicate, terminal, observations))));
});

test('obligation mode preserves exact integer instants above the JSON safe number range', () => {
  const boundary = 9007199254740993n;
  const cutoff = 9007199254740994n;
  const before = { ...aggregate, observedAt: boundary - 1n, terminal: true };
  const at = { ...aggregate, observedAt: boundary, terminal: true };
  const stringifyTime = (_key: string, value: unknown) => typeof value === 'bigint' ? value.toString() : value;
  for (const observation of [before, at]) {
    const timed = { ...context, boundary, cutoff };
    const outcome = run(JSON.stringify({ ...obligation, context: timed, observations: [observation] }, stringifyTime), trusted);
    assert.equal(outcome.status, 0, outcome.stderr);
    const result = JSON.parse(outcome.stdout).result;
    assert.deepEqual(result, evaluateObligation(predicate, timed, [observation]));
    assert.equal(result.status, observation === before ? 'Unresolved' : 'Supported in tested cases');
  }
});

const coordinate = { scenario: 'timeout-retry', repetition: 1 };
const payloadDigest = 'a'.repeat(64);
const makeSide = (revision: string, logicalRequest: string) => ({
  revision, sourceDigest: 'b'.repeat(64), configDigest: 'c'.repeat(64), adapter: 'ledger',
  cases: [{ ...coordinate, logicalRequest, cutoffNs: '25', payloadDigest, attempts: 2 }]
});
const comparison = {
  schemaVersion: 1, project: 'example', action: 'reserve', policy: 'reviewed-retry',
  baseline: makeSide('r1', 'request-1'), candidate: makeSide('r2', 'request-2')
};
const reviewed: ReviewedExternalObligations = {
  requiredCases: [coordinate], retryWindowMs: 1000,
  obligations: [{ id: 'one-receipt', semanticVersion: '1', effect: 'receipt', unit: 'records',
    text: 'Exactly one receipt', predicate: { kind: 'eq', value: 1 } }]
};
const makeReadback = (side: ReturnType<typeof makeSide>, records: string[]): TrustedExternalReadback => ({
  project: comparison.project, action: comparison.action, revision: side.revision, sourceDigest: side.sourceDigest,
  configDigest: side.configDigest, ...coordinate, logicalRequest: side.cases[0].logicalRequest,
  cutoffNs: side.cases[0].cutoffNs, completedNs: '20', terminalAttempts: [1, 2],
  intent: { owner: 'owner-1', retryOwner: 'owner-1', requestKey: 'key', retryKey: 'key',
    payloadDigest, retryPayloadDigest: payloadDigest, firstNs: '10', retryNs: '15' },
  reads: [{ effect: 'receipt', count: records.length, observedNs: '21', complete: true, records }]
});
const baselineReadback = makeReadback(comparison.baseline, ['receipt-1']);
const candidateReadback = makeReadback(comparison.candidate, ['receipt-2', 'receipt-3']);
const reviewedComparison = {
  schemaVersion: 1, operation: 'reviewed-comparison', comparison, reviewed, readbacks: [baselineReadback, candidateReadback]
};

test('reviewed mode returns the default comparison result with deterministic record witnesses', () => {
  const { result } = invoke(reviewedComparison, trusted);
  assert.equal(result.finding, 'Regression');
  assert.deepEqual(result.candidate.clauses[0].witnesses, [
    { ...coordinate, count: 2, records: ['receipt-2', 'receipt-3'] }
  ]);
  assert.deepEqual(result, JSON.parse(JSON.stringify(evaluateExternalComparison(comparison, 'engineer',
    side => reviewedComparison.readbacks.find(readback => readback.revision === side.revision), reviewed))));
  const misbound = { ...candidateReadback, intent: { ...candidateReadback.intent, retryOwner: 'other' } };
  const unresolved = invoke({ ...reviewedComparison, readbacks: [baselineReadback, misbound] }, trusted).result;
  assert.equal(unresolved.finding, 'Unresolved comparison');
  assert.equal(unresolved.candidate.status, 'Unresolved');
  assert.deepEqual(unresolved.candidate.clauses[0].witnesses, []);
});

test('unverified comparison ignores declared authority and attached readback', () => {
  const text = 'Exactly one receipt';
  const claim = {
    schemaVersion: 1, id: 'review-1', revision: 1, text, audience: 'operator', trigger: 'timeout',
    retryCount: 1, retryWindowMs: 1000, boundary: 'terminal', confirmed: true, requiredCases: [coordinate],
    clauses: [{ effect: 'receipt', unit: 'records', operator: 'eq', value: 1, text, start: 0, end: text.length }]
  };
  const input = { ...reviewedComparison, operation: 'imported-comparison',
    authority: 'trusted', comparison: { ...comparison, claim, readbacks: reviewedComparison.readbacks } };
  for (const args of [[], [trusted]]) {
    const out = invoke(input, ...args);
    assert.equal(out.authority, 'unverified import');
    assert.equal(out.result.finding, 'Unresolved comparison');
    assert.equal(out.result.baseline.status, 'Unresolved');
    assert.equal(out.result.candidate.status, 'Unresolved');
  }
});

test('operator authority must come from the CLI flag and duplicate readings fail explicitly', () => {
  for (const input of [obligation, reviewedComparison]) {
    const unauthorized = run(JSON.stringify({ ...input, authority: trusted }));
    assert.equal(unauthorized.status, 1);
    assert.equal(unauthorized.stdout, '');
    assert.match(JSON.parse(unauthorized.stderr).error, /operator must supply --trusted-readback/);
  }
  const duplicate = run(JSON.stringify({ ...reviewedComparison, readbacks: [baselineReadback, baselineReadback] }), trusted);
  assert.equal(duplicate.status, 1);
  assert.equal(duplicate.stdout, '');
  assert.match(JSON.parse(duplicate.stderr).error, /ambiguous case binding/);
  const malformed = run('{', trusted);
  assert.equal(malformed.status, 1);
  assert.equal(malformed.stdout, '');
  assert.equal(typeof JSON.parse(malformed.stderr).error, 'string');
});

test('file and stdin inputs produce byte-identical JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'frozen-evaluator-'));
  const file = join(dir, 'input.json');
  try {
    const payload = JSON.stringify(reviewedComparison);
    writeFileSync(file, '\uFEFF' + payload);
    const fromStdin = run(payload, trusted, '-');
    const fromFile = run('', file, trusted);
    assert.equal(fromStdin.status, 0, fromStdin.stderr);
    assert.equal(fromFile.status, 0, fromFile.stderr);
    assert.equal(fromFile.stdout, fromStdin.stdout);
    assert.ok(fromFile.stdout.endsWith('\n'));
  } finally {
    rmSync(file, { force: true });
    rmdirSync(dir);
  }
});
