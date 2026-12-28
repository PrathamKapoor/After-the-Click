import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCookedInvestigation } from '../src/cooked-investigation-planner.ts';
import type { ReviewedObligation } from '../src/guidance-review.ts';

const obligation: ReviewedObligation = {
  id: 'one-ticket', effect: 'ticket', semanticVersion: '1', unit: 'tickets', predicate: 'conditional', value: 1,
  predicateSpec: { kind: 'conditional', condition: 'native-503-prewrite', then: { kind: 'eq', value: 1 } },
  evidenceRequirements: ['cooked-sqlite-v1']
};
const boundary = { id: 'native-fault-boundary', available: true, summary: 'Authorized prewrite boundary verified.' } as const;
const saved = { id: 'retry-scope', available: true, summary: 'Saved response and retry verified.' } as const;
const record = { id: 'ticket-records', available: true, summary: 'Scoped ticket records verified.' } as const;
const terminal = { id: 'terminal-records', available: true, summary: 'Complete terminal records verified.' } as const;
const tools = [
  { id: 'native-fault-boundary', cost: 1 }, { id: 'retry-scope', cost: 1 },
  { id: 'ticket-records', cost: 2 }, { id: 'terminal-records', cost: 4 }
] as const;
const initial = {
  scenario: 'native-503-prewrite' as const,
  obligations: [obligation], outcomes: { baseline: [], candidate: [] }, checks: [], tools, remainingBudget: 5
};
const known = { id: obligation.id, effect: obligation.effect, status: 'Supported in tested cases' } as const;

test('a native prewrite investigation requires its own check before inspecting terminal effects', () => {
  assert.equal(planCookedInvestigation(initial).next?.id, 'native-fault-boundary');
  assert.equal(planCookedInvestigation({ ...initial, checks: [saved] }).next?.id, 'native-fault-boundary');
  assert.equal(planCookedInvestigation({ ...initial, tools: tools.slice(1) }).stop?.code, 'evidence-unavailable');
  assert.equal(planCookedInvestigation({ ...initial, remainingBudget: 0 }).stop?.code, 'budget');
  assert.equal(planCookedInvestigation({ ...initial, checks: [{ ...boundary, available: false }] }).stop?.code,
    'evidence-unavailable');
  assert.equal(planCookedInvestigation({ ...initial, checks: [boundary] }).next?.id, 'terminal-records');
});

test('native statuses require both the authorized fault boundary and scoped effect observations', () => {
  const outcomes = { baseline: [known], candidate: [known] };
  const tooEarly = planCookedInvestigation({ ...initial, outcomes, checks: [terminal] });
  assert.equal(tooEarly.next?.id, 'native-fault-boundary');
  assert.deepEqual(tooEarly.possibilities.map(item => item.possibleStatuses), [
    ['Supported in tested cases', 'Refuted'], ['Supported in tested cases', 'Refuted']
  ]);
  const boundaryOnly = planCookedInvestigation({ ...initial, outcomes, checks: [boundary] });
  assert.equal(boundaryOnly.next?.id, 'terminal-records');
  assert.deepEqual(boundaryOnly.possibilities, tooEarly.possibilities);
  assert.equal(planCookedInvestigation({ ...initial, outcomes, checks: [boundary, terminal] }).stop?.code, 'resolved');
});

test('a decisive partial read can settle native outcomes without spending on complete terminal records', () => {
  const refuted = { ...known, status: 'Refuted' } as const;
  const plan = planCookedInvestigation({
    ...initial, checks: [boundary, record], outcomes: { baseline: [refuted], candidate: [refuted] }, remainingBudget: 0
  });
  assert.equal(plan.stop?.code, 'resolved');
  assert.deepEqual(plan.possibilities.map(item => item.possibleStatuses), [['Refuted'], ['Refuted']]);
});

test('the planner does not use either scenario to establish the other trigger', () => {
  const savedObligation: ReviewedObligation = {
    ...obligation, predicateSpec: { kind: 'conditional', condition: 'saved-response-lost', then: { kind: 'eq', value: 1 } }
  };
  const savedEvidence = { ...initial, scenario: 'saved-response-lost' as const, checks: [saved] };
  assert.equal(planCookedInvestigation(savedEvidence).stop?.code, 'insufficient-evidence');
  assert.equal(planCookedInvestigation({ ...initial, checks: [boundary], obligations: [savedObligation] }).stop?.code,
    'insufficient-evidence');
  assert.equal(planCookedInvestigation({ ...savedEvidence, checks: [boundary], obligations: [savedObligation] }).next?.id,
    'retry-scope');
});
