import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventSources, inspectSource, ledgerSource } from '../src/source-evidence.ts';

test('observed source references pin exact lines and withhold changed excerpts', () => {
  const reference = eventSources('Committed')[0];
  const pinned = inspectSource(reference);
  assert.equal(pinned.state,'VERIFIED');
  assert.ok(reference.start > 0 && reference.end >= reference.start);
  assert.match(pinned.excerpt ?? '',/COMMIT/);
  assert.deepEqual(inspectSource(reference,()=>'modified'),{ ...reference,state:'CONTRADICTED',excerpt:null });
  assert.equal(inspectSource(reference,()=>{ throw new Error('absent'); }).state,'UNAVAILABLE');
  assert.equal(eventSources('Request accepted')[0].classification,'INFERRED');
  assert.match(inspectSource(ledgerSource()!).excerpt ?? '',/SELECT id/);
});