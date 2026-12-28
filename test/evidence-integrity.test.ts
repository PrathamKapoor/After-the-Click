import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.ts';
import { finished } from './test-client.ts';
import { aggregateSourceState } from '../src/source-evidence.ts';

async function client(app: ReturnType<typeof createApp>) {
  const url = await app.listen();
  let cookie = '';
  const call = (path: string, data?: object) => fetch(url + path, {
    method: data === undefined ? 'GET' : 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  cookie = (await call('/sessions', {account:'engineer'})).headers.get('set-cookie')!.split(';')[0];
  return call;
}
async function compare(call: Awaited<ReturnType<typeof client>>, key: string) {
  const claim = await (await call('/claims/confirm',{workflow:'workshop',effects:['booking','job'],schedules:['saved']})).json();
  const {id} = await (await call('/comparisons',{key,claim:claim.id,baseline:'A',candidate:'B',repeats:1})).json();
  const path = '/comparisons/'+id;
  const result = await finished(()=>call(path));
  return { path, id, result };
}

test('retained comparison seal invalidates prior approval, new approval and export after SQLite alteration, even after restoration/restart', async t => {
  const dir = mkdtempSync(join(tmpdir(),'click-evidence-seal-'));
  let app = createApp(dir);
  t.after(async()=>{await app.close(); rmSync(dir,{recursive:true,force:true});});
  let call = await client(app);
  const {id, path, result} = await compare(call,'changed');
  assert.equal(result.finding,'Regression');
  assert.equal(result.evidenceIntegrity.currentVerifiable,true);
  assert.equal(result.evidenceIntegrity.state,'verified');
  assert.match(result.reviewEvidence,/^[a-f0-9]{64}$/);
  assert.equal((await call(path+'/reviews',{text:'Evidence confirmed.',evidence:result.reviewEvidence})).status,201);
  const ledger = join(dir,result.candidate.runs[0].id+'.sqlite');
  const bytes = readFileSync(ledger);
  const db = new DatabaseSync(ledger);
  db.prepare('DELETE FROM effects WHERE effect=? AND attempt=?').run('job',2);
  db.close();
  const altered = await (await call(path)).json();
  assert.equal(altered.finding,'Unresolved comparison');
  assert.equal(altered.historicalFinding,'Regression');
  assert.equal(altered.evidenceIntegrity.currentVerifiable,false);
  assert.equal(altered.evidenceIntegrity.state,'changed');
  assert.equal(altered.reviewEvidence,null);
  const reviews = await (await call(path+'/reviews')).json();
  assert.equal(reviews.reviews[0].current,false);
  assert.match(reviews.reviews[0].invalidationReason,/integrity/i);
  assert.equal((await call(path+'/reviews',{text:'Stale approval.',evidence:result.reviewEvidence})).status,409);
  assert.equal((await call(path+'/export')).status,409);
  const historical = await (await call(path+'/export?historical=1')).json();
  assert.equal(historical.finding,'Unresolved comparison');
  assert.equal(historical.historicalFinding,'Regression');
  assert.equal(historical.evidenceIntegrity.currentVerifiable,false);
  // Captured record is unchanged by read-time verification.
  const stored = new DatabaseSync(join(dir,'workspace.sqlite'),{readOnly:true});
  const snapshot = JSON.parse(String(stored.prepare('SELECT value FROM comparisons WHERE id=?').get(id)!.value));
  stored.close();
  assert.equal(snapshot.finding,'Regression');
  assert.equal(snapshot.candidate.runs[0].counts.job,2);
  // Restore bytes: the observed integrity incident remains latched for this comparison.
  writeFileSync(ledger,bytes);
  await app.close();
  app = createApp(dir);
  call = await client(app);
  assert.equal((await (await call(path)).json()).evidenceIntegrity.currentVerifiable,false);
  assert.equal((await (await call(path+'/reviews')).json()).reviews[0].current,false);
  assert.equal((await call(path+'/reviews',{text:'After restore.',evidence:result.reviewEvidence})).status,409);
  const {id:rerun} = await (await call(path+'/rerun',{key:'rerun'})).json();
  const current = await finished(()=>call('/comparisons/'+rerun));
  assert.equal(current.finding,'Regression');
  assert.equal(current.evidenceIntegrity.currentVerifiable,true);
});

test('missing raw SQLite before restart and legacy unsealed snapshots cannot be approved', async t => {
  const dir = mkdtempSync(join(tmpdir(),'click-evidence-missing-'));
  let app = createApp(dir);
  t.after(async()=>{await app.close(); rmSync(dir,{recursive:true,force:true});});
  let call = await client(app);
  const missing = await compare(call,'missing');
  unlinkSync(join(dir,missing.result.baseline.runs[0].id+'.sqlite'));
  // Simulate a legacy report created before the seal format existed.
  const legacy = await compare(call,'legacy');
  await app.close();
  const db = new DatabaseSync(join(dir,'workspace.sqlite'));
  const old = JSON.parse(String(db.prepare('SELECT value FROM comparisons WHERE id=?').get(legacy.id)!.value));
  delete old.evidenceSeal;
  db.prepare('UPDATE comparisons SET value=? WHERE id=?').run(JSON.stringify(old),legacy.id);
  db.close();
  app = createApp(dir); call = await client(app);
  for(const [item,state] of [[missing,'missing'],[legacy,'historical-only']] as const){
    const result=await (await call(item.path)).json();
    assert.equal(result.evidenceIntegrity.state,state);
    assert.equal(result.finding,'Unresolved comparison');
    assert.equal(result.historicalFinding,'Regression');
    assert.equal(result.reviewEvidence,null);
    assert.equal((await call(item.path+'/reviews',{text:'Not current',evidence:item.result.reviewEvidence})).status,409);
    assert.equal((await call(item.path+'/export')).status,409);
  }
});

test('source evidence aggregates actual per-snippet states conservatively', () => {
  assert.equal(aggregateSourceState([]),'UNAVAILABLE');
  assert.equal(aggregateSourceState([{state:'VERIFIED'}]),'VERIFIED');
  assert.equal(aggregateSourceState([{state:'VERIFIED'},{state:'INFERRED'}]),'INFERRED');
  assert.equal(aggregateSourceState([{state:'VERIFIED'},{state:'UNAVAILABLE'}]),'UNAVAILABLE');
  assert.equal(aggregateSourceState([{state:'VERIFIED'},{state:'CONTRADICTED'}]),'CONTRADICTED');
});
