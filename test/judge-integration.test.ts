import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../src/server.ts';

test('judge sessions isolate comparisons and deny operator routes', async t => {
  const dir=mkdtempSync(join(tmpdir(),'click-judge-'));
  const app=createApp(dir,Date.now,undefined,{mode:'judge'});
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
  const url=await app.listen();
  const post=(path:string,body:unknown,cookie='')=>fetch(url+path,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  const login=async()=> (await post('/sessions',{account:'engineer'})).headers.get('set-cookie')!.split(';')[0];
  const first=await login(),second=await login();
  const claim=await (await post('/claims/confirm',{workflow:'workshop',effects:['booking','job'],schedules:['saved']},first)).json();
  const accepted=await post('/comparisons',{key:'same-key',baseline:'A',candidate:'B',claim:claim.id,schedules:['saved'],repeats:1},first);
  assert.equal(accepted.status,201);
  const {id}=await accepted.json();
  assert.equal((await fetch(url+'/comparisons/'+id,{headers:{cookie:second}})).status,404);
  assert.equal((await post('/source-analysis',{project:'bundled'},first)).status,404);
  assert.equal((await post('/trace-import',{trace:{}},first)).status,404);
  assert.equal((await post('/external-comparisons',{},first)).status,404);
  assert.equal((await post('/sessions',{account:'reviewer'})).status,403);
  assert.equal((await fetch(url+'/comparisons/'+id+'/source',{headers:{cookie:first}})).status,404);
  assert.equal((await fetch(url+'/app.js')).status,200);
  const studentLogin=await post('/sessions',{account:'student'});
  const student=studentLogin.headers.get('set-cookie')!.split(';')[0];
  const created=await post('/cases',{},student);
  assert.equal(created.status,201);
  const caseRef=(await created.json()).ref;
  const caseResponse=await fetch(url+'/cases/'+caseRef,{headers:{cookie:student}});
  assert.equal(caseResponse.status,200);
  assert.deepEqual(Object.keys(await caseResponse.json()),['message']);
  const student2=(await post('/sessions',{account:'student'})).headers.get('set-cookie')!.split(';')[0];
  assert.equal((await fetch(url+'/cases/'+caseRef,{headers:{cookie:student2}})).status,404);
  assert.equal((await post('/reset',{},first)).status,200);
  assert.equal((await fetch(url+'/session',{headers:{cookie:first}})).status,401);
  assert.equal((await fetch(url+'/session',{headers:{cookie:second}})).status,200);
  assert.equal((await fetch(url+'/comparisons/'+id,{headers:{cookie:second}})).status,404);
});

test('judge session caps synthetic portal work and reset restores capacity', async t => {
  const dir=mkdtempSync(join(tmpdir(),'click-judge-limit-'));
  const app=createApp(dir,Date.now,undefined,{mode:'judge'});
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
  const url=await app.listen();
  const post=(path:string,body:unknown,cookie='')=>fetch(url+path,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  const cookie=(await post('/sessions',{account:'engineer'})).headers.get('set-cookie')!.split(';')[0];
  for(let i=0;i<8;i++) assert.equal((await post('/portal',{build:'A',schedule:'saved'},cookie)).status,201);
  assert.equal((await post('/portal',{build:'A',schedule:'saved'},cookie)).status,429);
  assert.equal((await post('/reset',{},cookie)).status,200);
  const next=(await post('/sessions',{account:'engineer'})).headers.get('set-cookie')!.split(';')[0];
  assert.equal((await post('/portal',{build:'A',schedule:'saved'},next)).status,201);
});

test('judge can use an explicit HTTPS origin and serve only sanitized recorded evidence', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'click-judge-origin-'));
  const app=createApp(dir,Date.now,undefined,{mode:'judge',publicOrigin:'https://judge.example.test'});
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
  const url=await app.listen();
  const signIn=(origin:string)=>fetch(url+'/sessions',{method:'POST',headers:{origin,'content-type':'application/json',
    'x-forwarded-host':'untrusted.example.test','x-forwarded-proto':'https'},body:JSON.stringify({account:'engineer'})});
  const accepted=await signIn('https://judge.example.test');
  assert.equal(accepted.status,200);
  assert.match(accepted.headers.get('set-cookie') ?? '',/; Secure/);
  assert.equal((await signIn('https://untrusted.example.test')).status,403);
  const recorded=await fetch(url+'/demo/cooked-recorded');
  assert.equal(recorded.status,200);
  const evidence=await recorded.json();
  assert.equal(evidence.recorded,true);
  assert.equal(evidence.examples.length,3);
  assert.doesNotMatch(JSON.stringify(evidence),/payloadDigest|logicalRequest|ownerId|store.sqlite/);
  assert.equal((await fetch(url+'/cooked/runs')).status,404);
});

test('concurrent judge visitors cannot reopen another visitor’s work after reset or restart', async t=>{
  const directory=mkdtempSync(join(tmpdir(),'click-judge-restart-'));
  let app=createApp(directory,Date.now,undefined,{mode:'judge'});
  t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
  let url=await app.listen();
  function post(path:string,value:unknown,cookie='') {
    return fetch(url+path,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(value)});
  }
  async function visit() {
    const response=await post('/sessions',{account:'engineer'});
    assert.equal(response.status,200);
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  async function compare(cookie:string) {
    const claim=await post('/claims/confirm',{workflow:'workshop',effects:['booking','job'],schedules:['saved']},cookie);
    assert.equal(claim.status,201);
    const response=await post('/comparisons',{key:'independent-same-key',baseline:'A',candidate:'B',claim:(await claim.json()).id,schedules:['saved'],repeats:1},cookie);
    assert.equal(response.status,201);
    return (await response.json()).id as string;
  }
  const get=(path:string,cookie:string)=>fetch(url+path,{headers:{cookie}});
  const [first,second]=await Promise.all([visit(),visit()]);
  const [firstId,secondId]=await Promise.all([compare(first),compare(second)]);
  assert.notEqual(firstId,secondId);
  assert.equal((await get('/comparisons/'+firstId+'/export',second)).status,404);
  assert.equal((await get('/comparisons/'+secondId+'/export',first)).status,404);
  assert.equal((await post('/reset',{},first)).status,200);
  assert.equal((await get('/comparisons/'+firstId,first)).status,401);
  assert.equal((await get('/comparisons/'+secondId,second)).status,200);
  await app.close();
  app=createApp(directory,Date.now,undefined,{mode:'judge'});
  url=await app.listen();
  assert.equal((await get('/comparisons/'+secondId,second)).status,401);
  const afterRestart=await visit();
  assert.equal((await get('/comparisons/'+secondId,afterRestart)).status,404);
  assert.notEqual(await compare(afterRestart),secondId);
});
