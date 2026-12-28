import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareObligations, supported, refuted } from '../src/evaluate.ts';

test('B to C retains new booking regression beside existing notification defect', () => {
  const result = compareObligations(
    [{ id:'booking', version:1, status:supported }, { id:'notification', version:1, status:refuted }],
    [{ id:'booking', version:1, status:refuted }, { id:'notification', version:1, status:refuted }]);
  assert.equal(result.finding, 'Regression');
  assert.deepEqual(result.transitions.map(t => t.transition), ['Newly contradicted', 'Existing contradiction']);
});

test('shared, changed and unmatched obligations have a stable order', () => {
  const baseline = [{id:'removed',version:1,status:refuted}, {id:'changed',version:1,status:supported},
    {id:'booking',version:1,status:refuted}, {id:'job',version:1,status:refuted}];
  const candidate = [{id:'job',version:1,status:refuted}, {id:'added',version:1,status:supported},
    {id:'booking',version:1,status:supported}, {id:'changed',version:2,status:refuted}];
  const result = compareObligations(baseline,candidate);
  assert.deepEqual(result,compareObligations([...baseline].reverse(),[...candidate].reverse()));
  assert.deepEqual(result.transitions.map(entry=>[entry.id,entry.transition]),[
    ['added','Added obligation'], ['booking','Possible fix in tested cases'], ['changed','Incomparable'],
    ['job','Existing contradiction'], ['removed','Removed obligation']
  ]);
});

test('all supported, refuted and unresolved transitions remain explicit', () => {
  const rows = [
    [supported,supported,'Unchanged supported'],[supported,refuted,'Newly contradicted'],[supported,'Unresolved','Lost evidence'],
    [refuted,supported,'Possible fix in tested cases'],[refuted,refuted,'Existing contradiction'],[refuted,'Unresolved','Lost evidence'],
    ['Unresolved',supported,'Newly supported'],['Unresolved',refuted,'Newly available evidence'],['Unresolved','Unresolved','Persisting uncertainty']
  ];
  for (const [a,b,expected] of rows) assert.equal(compareObligations([{id:'a',version:1,status:a}],[{id:'a',version:1,status:b}]).transitions[0].transition,expected);
  assert.equal(compareObligations([{id:'a',version:1,status:supported}],[{id:'a',version:2,status:refuted}]).transitions[0].transition,'Incomparable');
  assert.equal(compareObligations([],[{id:'a',version:1,status:supported}]).transitions[0].transition,'Added obligation');
  assert.equal(compareObligations([{id:'a',version:1,status:supported}],[]).transitions[0].transition,'Removed obligation');
});
