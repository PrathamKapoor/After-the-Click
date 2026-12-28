import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateObligation } from '../src/obligations.ts';
import type { ConditionEvidence, EvidenceContext, Observation, Predicate } from '../src/obligations.ts';

const context: EvidenceContext = {
  application: 'app', run: 'run', revision: 'r1', effect: 'shipment', request: 'req',
  owner: 'owner', collector: 'ledger', boundary: 10, cutoff: 20
};
const observation: Observation = {
  ...context, kind: 'records', count: 1, records: [{ id: 'shipment-1' }],
  complete: true, terminal: true, observedAt: 15
};
const exists = { kind: 'exists' } as const;

for (const kind of ['conditional', 'required-effect'] as const) {
  const guarded = { kind, condition: 'accepted', then: exists } as const;

  test(`${kind} with an established trigger evaluates the consequent`, () => {
    const supporting = evaluateObligation(guarded, context, [observation], { accepted: 'established' });
    assert.equal(supporting.applicability, 'applicable');
    assert.equal(supporting.status, 'Supported in tested cases');
    assert.deepEqual(supporting.witnesses, ['shipment-1']);

    const refuting = evaluateObligation(guarded, context,
      [{ ...observation, count: 0, records: [] }], { accepted: 'established' });
    assert.equal(refuting.applicability, 'applicable');
    assert.equal(refuting.status, 'Refuted');
  });

  test(`${kind} with an explicitly false trigger is vacuous`, () => {
    const result = evaluateObligation(guarded, context, [observation], { accepted: 'not-established' });
    assert.equal(result.applicability, 'not-applicable');
    assert.equal(result.status, 'Unresolved');
    assert.deepEqual(result.witnesses, []);
    assert.equal(result.lowerBound, undefined);
  });

  test(`${kind} keeps absent and unknown trigger evidence unresolved`, () => {
    const examples: ConditionEvidence[] = [{}, { accepted: 'unknown' }];
    for (const conditions of examples) {
      const result = evaluateObligation(guarded, context, [observation], conditions);
      assert.equal(result.applicability, 'applicability-unresolved');
      assert.equal(result.status, 'Unresolved');
      assert.deepEqual(result.witnesses, []);
      assert.equal(result.lowerBound, undefined);
    }
  });
}

test('nested guards follow the consequent only after the outer trigger is established', () => {
  const guarded: Predicate = { kind: 'conditional', condition: 'accepted', then: {
    kind: 'required-effect', condition: 'dispatched', then: exists
  } };
  const falseInner = evaluateObligation(guarded, context, [observation], {
    accepted: 'established', dispatched: 'not-established'
  });
  assert.equal(falseInner.applicability, 'not-applicable');
  const unknownOuter = evaluateObligation(guarded, context, [observation], {
    accepted: 'unknown', dispatched: 'not-established'
  });
  assert.equal(unknownOuter.applicability, 'applicability-unresolved');
});

test('an unguarded predicate is applicable with or without evidence', () => {
  assert.equal(evaluateObligation(exists, context, []).applicability, 'applicable');
  const result = evaluateObligation(exists, context, [observation]);
  assert.equal(result.applicability, 'applicable');
  assert.deepEqual(result.excludedObservations, []);
});

test('irrelevant scope, non-authoritative kinds and out-of-window rows leave valid evidence usable', () => {
  const result = evaluateObligation(exists, context, [
    { ...observation, application: 'other', effect: 'refund', count: -1 },
    { ...observation, kind: 'telemetry' },
    observation,
    { ...observation, count: -1, observedAt: 9 },
    { ...observation, observedAt: 21 }
  ]);
  assert.equal(result.status, 'Supported in tested cases');
  assert.deepEqual(result.witnesses, ['shipment-1']);
  assert.deepEqual(result.excludedObservations.map(({ index, code, field, effect, mayContinue, affectsCompleteness }) =>
    ({ index, code, field, effect, mayContinue, affectsCompleteness })), [
    { index: 0, code: 'scope-mismatch', field: 'scope', effect: 'shipment', mayContinue: true, affectsCompleteness: false },
    { index: 1, code: 'non-authoritative-kind', field: 'kind', effect: 'shipment', mayContinue: true, affectsCompleteness: false },
    { index: 3, code: 'before-boundary', field: 'observedAt', effect: 'shipment', mayContinue: true, affectsCompleteness: false },
    { index: 4, code: 'after-cutoff', field: 'observedAt', effect: 'shipment', mayContinue: true, affectsCompleteness: false }
  ]);
  assert.deepEqual(result.excludedObservations[0].fields, ['application', 'effect']);
});

test('malformed rows affecting the requested effect preserve uncertainty', () => {
  const result = evaluateObligation(exists, context, [
    { ...observation, count: -1 },
    observation,
    { ...observation, complete: 'yes' } as unknown as Observation,
    { ...observation, terminal: 'yes' } as unknown as Observation,
    { ...observation, observedAt: 15n },
    { ...observation, records: [] }
  ]);
  assert.equal(result.status, 'Unresolved');
  assert.deepEqual(result.witnesses, []);
  assert.equal(result.lowerBound, undefined);
  assert.deepEqual(result.excludedObservations.map(({ index, code, field }) => ({ index, code, field })), [
    { index: 0, code: 'invalid-count', field: 'count' },
    { index: 2, code: 'invalid-completeness', field: 'complete' },
    { index: 3, code: 'invalid-terminal', field: 'terminal' },
    { index: 4, code: 'invalid-time', field: 'observedAt' },
    { index: 5, code: 'invalid-records', field: 'records' }
  ]);
  assert.ok(result.excludedObservations.every(exclusion => exclusion.affectsCompleteness &&
    exclusion.effect === 'shipment' && exclusion.mayContinue && exclusion.message.length > 0));
});
