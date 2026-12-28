import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.ts';
import { finished } from './test-client.ts';

test('internal equipment transfer derives findings from two differently named durable effects', async t => {
  const dir = mkdtempSync(join(tmpdir(),'click-equipment-'));
  const app = createApp(dir);
  t.after(async () => { await app.close(); rmSync(dir,{recursive:true,force:true}); });
  const url = await app.listen();
  let cookie = '';
  const call = (path: string,data?: object) => fetch(url+path,{
    method:data?'POST':'GET',headers:{cookie,'content-type':'application/json'},body:data?JSON.stringify(data):undefined
  });
  cookie = (await call('/sessions',{account:'engineer'})).headers.get('set-cookie')!.split(';')[0];
  const {id:claim} = await (await call('/claims/confirm',{workflow:'equipment',effects:['pickup','hold']})).json();
  const {id} = await (await call('/comparisons',{
    key:'transfer',baseline:'K',candidate:'R',claim,repeats:1,schedules:['late_stop','saved','late_save','closed']
  })).json();
  const result = await finished(() => call('/comparisons/'+id));
  const expected: Record<string,number> = { late_stop:1, saved:2, late_save:2, closed:1 };
  assert.equal(result.finding,'Regression');
  assert.equal(result.candidate.runs.length,4);
  for (const run of result.candidate.runs) assert.deepEqual(run.counts,{hold:1,pickup:expected[run.schedule]});
  assert.deepEqual(result.candidate.clauses.map((clause: { effect: string; status: string }) => [clause.effect,clause.status]),
    [['hold','Supported in tested cases'],['pickup','Refuted']]);
});
