import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { finished } from './test-client.ts';

test('current source, configuration and dependency edits invalidate approval and export without erasing history', async t => {
  const root = mkdtempSync(join(tmpdir(), 'click-provenance-'));
  for (const path of ['src','public','scripts','node_modules/typescript','package.json','package-lock.json']) cpSync(resolve(path), join(root,path), {recursive:true});
  const { createApp } = await import(pathToFileURL(join(root,'src/server.ts')).href);
  let app = createApp(join(root,'data'));
  t.after(async()=>{ await app.close(); rmSync(root,{recursive:true,force:true}); });
  const login = async () => {
    const url = await app.listen(); let cookie = '';
    const call = (path: string, data?: object) => fetch(url+path,{method:data===undefined?'GET':'POST',headers:{cookie,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
    cookie = (await call('/sessions',{account:'engineer'})).headers.get('set-cookie')!.split(';')[0];
    return call;
  };
  let call = await login();
  for (const [index,file] of ['src/fixture.ts','src/contracts.ts','package-lock.json','node_modules/typescript/lib/typescript.js'].entries()) {
    const claim = await (await call('/claims/confirm',{workflow:'workshop',effects:['booking','job'],schedules:['saved']})).json();
    const {id} = await (await call('/comparisons',{key:'provenance-'+index,claim:claim.id,baseline:'A',candidate:'B',repeats:1})).json();
    const path = '/comparisons/'+id;
    const before = await finished(()=>call(path));
    assert.equal(before.evidenceIntegrity.currentVerifiable,true);
    assert.equal((await call(path+'/reviews',{text:'Approved',evidence:before.reviewEvidence})).status,201);
    const target=join(root,file), original=readFileSync(target);
    writeFileSync(target,Buffer.concat([original,Buffer.from('\n')]));
    const after = await (await call(path)).json();
    assert.equal(after.evidenceIntegrity.currentVerifiable,false, file);
    assert.equal(after.finding,'Unresolved comparison');
    assert.equal(after.historicalFinding,before.finding);
    assert.equal((await (await call(path+'/reviews')).json()).reviews[0].current,false);
    assert.equal((await call(path+'/reviews',{text:'stale',evidence:before.reviewEvidence})).status,409);
    assert.equal((await call(path+'/export')).status,409);
    const historical=await (await call(path+'/export?historical=1')).json();
    assert.equal(historical.historicalFinding,before.finding);
    writeFileSync(target,original);
    await app.close(); app=createApp(join(root,'data')); call=await login();
    assert.equal((await (await call(path)).json()).evidenceIntegrity.currentVerifiable,false);
  }
});
