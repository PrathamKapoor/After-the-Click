import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareObligations, selectVerdict, type ComparisonObligation } from '../src/platform/registry.ts';

const PREDICATE = JSON.stringify({ effect: 'bookings', expectation: 'count_at_most_one' });

function obligation(id: string, overrides?: Partial<ComparisonObligation>): ComparisonObligation {
  return {
    id,
    kind: 'at_most_once',
    title: 'At most once: bookings',
    predicate: PREDICATE,
    effectId: 'route:POST /bookings',
    operation: null,
    revisionDigest: 'a'.repeat(64),
    reviewState: 'approved',
    verdict: null,
    ...overrides
  };
}

test('comparison identity: same predicate with a different effect binding is an applicability change, not a match (Build 33A.1)', () => {
  const reference = [obligation('ref-1')];
  const candidate = [obligation('cand-1', { effectId: 'queue:confirmation-jobs' })];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'applicability_changed', 'same predicate text with a different effect must not match');
});

test('comparison identity: same predicate and effect with a different operation is an applicability change', () => {
  const reference = [obligation('ref-1', { operation: 'idempotent_retry' })];
  const candidate = [obligation('cand-1', { operation: 'duplicate_resource' })];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'applicability_changed');
});

test('comparison identity: duplicate candidate matches stay unresolved with a diagnostic (Build 33A.1)', () => {
  const reference = [obligation('ref-1')];
  const candidate = [
    obligation('cand-1', { verdict: 'supported' }),
    obligation('cand-2', { verdict: 'contradicted' })
  ];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'unresolved');
  assert.match(comparison.rows[0].ambiguity ?? '', /ambiguous/);
});

test('comparison identity: identical predicate, effect and operation DO match and transition', () => {
  const reference = [obligation('ref-1', { verdict: 'contradicted' })];
  const candidate = [obligation('cand-1', { revisionDigest: 'b'.repeat(64), verdict: 'supported' })];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'possible_fix');
});

test('verdict selection: the latest completed investigation wins deterministically; cancelled and failed never contribute (Build 33A.2)', () => {
  const investigations = [
    { id: 'inv-old', obligation_id: 'obl-1', verdict: 'contradicted', status: 'complete', created_at: '2026-01-01T00:00:00Z' },
    { id: 'inv-cancelled', obligation_id: 'obl-1', verdict: 'supported', status: 'cancelled', created_at: '2026-01-02T00:00:00Z' },
    { id: 'inv-failed', obligation_id: 'obl-1', verdict: 'supported', status: 'failed', created_at: '2026-01-03T00:00:00Z' },
    { id: 'inv-new', obligation_id: 'obl-1', verdict: 'supported', status: 'complete', created_at: '2026-01-04T00:00:00Z' }
  ];
  // Row order is deliberately not newest-first: arbitrary ordering must not
  // decide the verdict.
  investigations.reverse();
  const selected = selectVerdict(investigations as never);
  assert.equal(selected.get('obl-1')?.verdict, 'supported');
  assert.equal(selected.get('obl-1')?.investigationId, 'inv-new');
  // A tie on created_at breaks deterministically by id.
  const tied = [
    { id: 'inv-aaa', obligation_id: 'obl-2', verdict: 'contradicted', status: 'complete', created_at: '2026-01-05T00:00:00Z' },
    { id: 'inv-zzz', obligation_id: 'obl-2', verdict: 'supported', status: 'complete', created_at: '2026-01-05T00:00:00Z' }
  ];
  const tiedSelection = selectVerdict(tied as never);
  assert.equal(tiedSelection.get('obl-2')?.investigationId, 'inv-zzz', 'tie-break by id descending is deterministic');
});

test('comparison compatibility: identical revisions are a self-check and not a verified release comparison (Build 33A.4)', () => {
  // Enforced in compareProjectSnapshots; the unit contract here is that the
  // transition set never fabricates a release verdict from one revision.
  const same = [obligation('ref-1', { verdict: 'supported' })];
  const comparison = compareObligations(same, same.map(entry => ({ ...entry, id: 'cand-1' })));
  assert.equal(comparison.rows[0].transition, 'unchanged_supported');
});

test('source revision changes: obligations reviewed against an older revision change applicability (Build 33A.6)', () => {
  const reference = [obligation('ref-1', { revisionDigest: 'a'.repeat(64), verdict: 'supported' })];
  const candidate: ComparisonObligation[] = [];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'applicability_changed');
  assert.equal(comparison.rows[0].candidateState, null);
});
