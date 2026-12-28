import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createApp } from '../src/server.ts';

test('case investigation history remains scoped across a server restart', async () => {
  const dir = mkdtempSync(join(tmpdir(),'click-persist-http-'));
  let app = createApp(dir);
  try {
    let url = await app.listen();
    const post = (route: string, data: unknown, cookie = '') => fetch(url + route, {
      method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(data)
    });
    const login = async (account: string) =>
      (await post('/sessions',{account})).headers.get('set-cookie')!.split(';')[0];
    const student = await login('student');
    const reviewer = await login('reviewer');
    const entry = await post('/cases',{},student);
    const {ref} = await entry.json();
    const initial = await (await fetch(url+'/cases/'+ref,{headers:{cookie:reviewer}})).json();
    const launch = await post('/investigations',{case:ref,question:'status',cutoff:initial.cutoff,key:'persisted-check'},reviewer);
    assert.equal(launch.status,202);
    const {id} = await launch.json();
    let outcome;
    for(let i=0;i<100;i++) {
      outcome = await (await fetch(url+'/investigations/'+id,{headers:{cookie:reviewer}})).json();
      if(outcome.status==='complete') break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(outcome.status,'complete');
    assert.equal(outcome.reason,'Resolved');
    await app.close();
    app = createApp(dir);
    url = await app.listen();
    const reviewerAgain = await login('reviewer');
    const other = await login('student-2');
    const saved = await fetch(url+'/investigations/'+id,{headers:{cookie:reviewerAgain}});
    assert.equal(saved.status,200);
    assert.deepEqual(await saved.json(),outcome);
    const history = await fetch(url+'/cases/'+ref+'/investigations',{headers:{cookie:reviewerAgain}});
    assert.equal(history.status,200);
    assert.equal((await history.json()).investigations.length,1);
    assert.equal((await fetch(url+'/investigations/'+id,{headers:{cookie:other}})).status,404);
    assert.equal((await fetch(url+'/cases/'+ref+'/investigations',{headers:{cookie:other}})).status,404);
  } finally {
    await app.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
