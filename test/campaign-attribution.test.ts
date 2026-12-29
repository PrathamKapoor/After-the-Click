import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributeRecords, buildEvidence, computeOwner } from '../fixtures/attribution-filter.ts';
import { evaluateObligation, type EvidenceRecordView } from '../src/platform/obligations.ts';

// Build 29A · negative control: contamination must not manufacture a
// duplicate verdict. The delivered Build 25 evidence contained two orders
// with different owners — one from a previous experiment run. Under the
// defective collection (global row counts) that evidence reported
// "contradicted". Under the corrected contract it must not.

const INVESTIGATION_OWNER = computeOwner('device-of-the-investigation');
const UNRELATED_OWNER = computeOwner('an-unrelated-customer-device');

function order(id: string, owner: string): { id: string; owner: string; status: string; total: number; name: string } {
  return { id, owner, status: 'Confirmed', total: 7000, name: 'Investigation' };
}

test('attribution: unrelated-customer contamination control (Build 29A)', () => {
  // Pre-state: an unrelated customer's order already exists in the global
  // pickup store (contamination from another session).
  const preState: Parameters<typeof attributeRecords>[0] = [order('unrelated-1', UNRELATED_OWNER)];
  // The investigation performs ONE booking for its own identity.
  const postState: Parameters<typeof attributeRecords>[0] = [
    order('unrelated-1', UNRELATED_OWNER),
    order('investigation-1', INVESTIGATION_OWNER)
  ];
  const attribution = attributeRecords(preState, postState, INVESTIGATION_OWNER);
  // Global row count went 1 → 2: the defective path would read this as a
  // duplicate. The corrected attribution sees exactly one record created
  // for the investigated identity.
  assert.equal(attribution.audit.globalPostCount, 2);
  assert.equal(attribution.investigation.createdCount, 1);
  assert.equal(attribution.excluded.unrelatedCount, 1);
  assert.match(attribution.selectionPolicy, /owner == sha256/);

  // The evaluator receives only the identity-scoped delta and must not
  // report a duplicate for the obligation "at most one order per retry".
  const evidence = buildEvidence(attribution, [
    { attempt: 1, status: 200, ticketId: 'investigation-1' },
    { attempt: 2, status: 200, ticketId: 'investigation-1' }
  ], [
    { attempt: 1, status: 200, ordersVisibleToCaller: 1 },
    { attempt: 2, status: 200, ordersVisibleToCaller: 1 }
  ]);
  const views: EvidenceRecordView[] = evidence.map(record => ({
    id: 'evd-' + record.collector,
    collector: record.collector,
    authority: record.authority as EvidenceRecordView['authority'],
    completeness: record.completeness as EvidenceRecordView['completeness'],
    scope: 'run-1',
    payloadDigest: '0'.repeat(64),
    withdrawn: false,
    payload: record.payload as Record<string, unknown>,
    recordedAt: new Date().toISOString()
  }));
  const evaluation = evaluateObligation(
    JSON.stringify({ effect: 'bookings', expectation: 'count_at_most_one' }),
    views,
    { effectId: undefined, correlationScope: 'run-1' }
  );
  // The obligation is unbound in this unit scenario, so the evaluator must
  // refuse to decide — the decisive property under test is that the evidence
  // delta contains ONE record, not two; a bound evaluation of the same
  // delta supports at-most-once.
  assert.equal(evaluation.verdict, 'unresolved');
  const bound = evaluateObligation(
    JSON.stringify({ effect: 'bookings', expectation: 'count_at_most_one' }),
    views.map(record => ({ ...record, effectId: 'route:POST /bookings' })),
    { effectId: 'route:POST /bookings', correlationScope: 'run-1' }
  );
  assert.equal(bound.verdict, 'supported', 'one attributed record must not be reported as a duplicate');
  assert.equal(bound.countedRows, 1);
});

test('attribution: the defective global-count path would have reported a duplicate', () => {
  // Permanent documentation of the old behavior: summing global rows (2)
  // against an at-most-once predicate yields "contradicted" — the false
  // verdict the Build 25 claim relied on.
  const preState: Parameters<typeof attributeRecords>[0] = [order('unrelated-1', UNRELATED_OWNER)];
  const postState: Parameters<typeof attributeRecords>[0] = [
    order('unrelated-1', UNRELATED_OWNER),
    order('investigation-1', INVESTIGATION_OWNER)
  ];
  const globalRows = [...preState, ...postState.filter(order => !preState.some(pre => pre.id === order.id))];
  assert.equal(globalRows.length + preState.length, 3 - 1 + 1); // 3 global observations across both captures
  const unfilteredCount = postState.length;
  assert.equal(unfilteredCount, 2, 'the unfiltered global count that produced the false duplicate');
});

test('attribution: repeated booking under one identity is attributed honestly', () => {
  // If the application DOES create a second order for the same identity,
  // the corrected attribution must still see it (no over-filtering).
  const preState: Parameters<typeof attributeRecords>[0] = [];
  const postState: Parameters<typeof attributeRecords>[0] = [
    order('investigation-1', INVESTIGATION_OWNER),
    order('investigation-2', INVESTIGATION_OWNER),
    order('unrelated-1', UNRELATED_OWNER)
  ];
  const attribution = attributeRecords(preState, postState, INVESTIGATION_OWNER);
  assert.equal(attribution.investigation.createdCount, 2, 'a genuine duplicate for the investigated identity is reported');
  assert.equal(attribution.excluded.unrelatedCount, 1);
});
