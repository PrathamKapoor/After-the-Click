import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verificationBeforeConfirmation } from '../src/identity-rule.ts';
test('identity verification uses matching final commit context independently of email', () => {
  const context = { identity: 'synthetic', revision: 'r3', policy: 'p1', config: 'c3' };
  const commit = { ...context, committedAt: 5, final: true, email: 'rejected' };
  const affirmative = { ...context, state: 'verified' as const, effectiveAt: 4, observedAt: 4 };
  const negative = { ...affirmative, state: 'unverified' as const };
  assert.equal(verificationBeforeConfirmation(commit, [affirmative], 8), 'Verified');
  assert.equal(verificationBeforeConfirmation(commit, [negative], 8), 'Contradicted');
  assert.equal(verificationBeforeConfirmation(commit, [{ ...negative, revision: 'r2' }], 8), 'Uncertain');
  assert.equal(verificationBeforeConfirmation(commit, [affirmative, negative], 8), 'Uncertain');
  assert.equal(verificationBeforeConfirmation(commit, [{...negative,observedAt: 10}], 8), 'Uncertain');
});