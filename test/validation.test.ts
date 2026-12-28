import assert from 'node:assert/strict';
import { test } from 'node:test';
import { manifests } from '../src/contracts.ts';
import { validatePair, acceptEvents, span } from '../src/validation.ts';

test('bundled imports validate field paths and Unicode offsets round trip', () => {
  assert.deepEqual(validatePair(manifests.slice(0,2)).map(m => m.build), ['A','B']);
  const changed = structuredClone(manifests.slice(0,2));
  changed[1].effects[1].id = changed[1].effects[0].id;
  assert.throws(() => validatePair(changed), /manifests\[1\]\.effects\[1\]\.id/);
  const [a,b] = structuredClone(manifests.slice(0,2));
  b.components[0].source.revision = a.revision;
  assert.throws(() => validatePair([a,b]), /components\[0\]\.source\.revision/);
  const dangling = structuredClone(a);
  dangling.edges[0].to = 'nonexistent';
  assert.throws(() => validatePair([dangling,manifests[1]]), /edges\[0\]\.to/);
  const { retryWindow: _, ...incomplete } = a;
  assert.throws(() => validatePair([incomplete,manifests[1]]), /retryWindow/);
  const source = '🛠️ Café — exactly one booking.';
  const actual = span(source, 'exactly one booking');
  assert.equal(source.slice(actual.start, actual.end), actual.text);
});
test('event transport deduplicates identical retransmissions and rejects import duplicates and conflicts', () => {
  const event = { schemaVersion: 1, id: 'e1', run: 'run1', workflow: 'workshop', revision: 'workshop-A-1', configDigest: 'config',
    logical: 'request1', attemptId: 'attempt1', sequence: 1, parent: null, component: 'portal', attempt: 1,
    operation: 'clicked', at: 10, observedAt: 11 };
  assert.equal(acceptEvents([event,event], true).length, 1);
  assert.throws(() => acceptEvents([event,event]), /duplicate/);
  assert.throws(() => acceptEvents([event,{...event, at: 9}], true), /conflict/);
  assert.throws(() => acceptEvents([{...event, parent: 'missing'}]), /parent/);
  assert.throws(() => acceptEvents([event,{...event,id:'e2',sequence:2,parent:'e1',revision:'different'}]), /revision/);
  assert.deepEqual(acceptEvents([event,{...event,id:'e3',sequence:3,parent:'e1'}]).map(e=>e.sequence),[1,3]);
});
