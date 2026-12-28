import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.ts';
import { finished } from './test-client.ts';
import type { evaluate } from '../src/evaluate.ts';

type Side = 'baseline' | 'candidate';
type LiveRelease = ReturnType<typeof evaluate>;
type PortableRelease = {
  clauses: { effect: string; witnesses: string[]; recordWitnesses: { run: string; records: string[] }[] }[];
  runs: { reference: string; records: { reference: string; effect: string }[] }[];
};

test('multiple obligation transitions survive API, restart and redacted export', async t => {
  const dir = mkdtempSync(join(tmpdir(),'click-07a-'));
  let app = createApp(dir);
  t.after(async () => { await app.close(); rmSync(dir,{recursive:true,force:true}); });
  let url = await app.listen();
  let cookie = '';
  const call = (path:string,data?:object) => fetch(url+path,{method:data?'POST':'GET',
    headers:{cookie,'content-type':'application/json'},body:data?JSON.stringify(data):undefined});
  const login = async () => { cookie=(await call('/sessions',{account:'engineer'})).headers.get('set-cookie')!.split(';')[0]; };
  await login();
  const claim = await (await call('/claims/confirm',{workflow:'workshop',effects:['booking','job'],schedules:['saved']})).json();
  const expectations = [
    ['A','B',['Unchanged supported','Newly contradicted']],
    ['B','C',['Newly contradicted','Existing contradiction']],
    ['C','B',['Possible fix in tested cases','Existing contradiction']],
    ['C','A',['Possible fix in tested cases','Possible fix in tested cases']]
  ] as const;
  const ids:string[]=[];
  const assertExportWitnesses = (result: Record<Side, LiveRelease>, exported: Record<Side, PortableRelease>) => {
    for (const side of ['baseline', 'candidate'] as const) {
      const live = result[side];
      const portable = exported[side];
      for (const clause of live.clauses) {
        const exportedClause = portable.clauses.find(entry => entry.effect === clause.effect);
        assert.ok(exportedClause);
        const expected = clause.witnesses.map(id => {
          const index = live.runs.findIndex(run => run.id === id);
          assert.notEqual(index, -1);
          return `${side}-${index + 1}`;
        });
        assert.deepEqual(exportedClause.witnesses, expected);
        assert.ok(expected.every(reference => portable.runs.some(run => run.reference === reference)));
        assert.deepEqual(exportedClause.recordWitnesses, clause.recordWitnesses.map(witness => {
          const runIndex = live.runs.findIndex(run => run.id === witness.runId);
          assert.notEqual(runIndex, -1);
          const run = `${side}-${runIndex + 1}`;
          const records = witness.records.map(id => {
            const index = live.runs[runIndex].records.findIndex(record => record.id === id);
            assert.notEqual(index, -1);
            const reference = `${run}-record-${index + 1}`;
            assert.ok(portable.runs[runIndex].records.some(record => record.reference === reference && record.effect === clause.effect));
            assert.ok(!JSON.stringify(portable).includes(id));
            return { index, reference };
          }).sort((left, right) => left.index - right.index).map(({ reference }) => reference);
          return { run, records };
        }));
      }
      assert.ok(live.runs.every(run => !JSON.stringify(portable).includes(run.id)));
    }
  };
  for (const [baseline,candidate,expected] of expectations) {
    const response=await call('/comparisons',{baseline,candidate,claim:claim.id,key:baseline+candidate,schedules:['saved'],repeats:1});
    assert.equal(response.status,201);
    const {id}=await response.json(); ids.push(id);
    const result=await finished(()=>call('/comparisons/'+id));
    assert.deepEqual(result.transitions.map((x:{transition:string})=>x.transition),expected);
    const exported = await (await call('/comparisons/'+id+'/export')).json();
    assert.deepEqual(exported.transitions,result.transitions);
    assertExportWitnesses(result, exported);
  }
  await app.close();
  app=createApp(dir); url=await app.listen(); await login();
  for (let i=0;i<ids.length;i++) {
    const result=await (await call('/comparisons/'+ids[i])).json();
    const exported=await (await call('/comparisons/'+ids[i]+'/export')).json();
    assert.deepEqual(result.transitions.map((x:{transition:string})=>x.transition),expectations[i][2]);
    assert.deepEqual(exported.transitions,result.transitions);
    assertExportWitnesses(result, exported);
  }
});
