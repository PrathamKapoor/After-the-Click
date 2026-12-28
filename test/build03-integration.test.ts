import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server.ts';

test('reviewed source and imported spans require independent terminal records in the library transfer', async t=>{
  const directory = mkdtempSync(join(tmpdir(),'click-build03-'));
  const app = createApp(directory);
  t.after(async()=>{
    await app.close();
    rmSync(directory,{recursive:true,force:true});
  });
  const url = await app.listen();
  async function login(account: string) {
    const response = await fetch(url+'/sessions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({account})});
    assert.equal(response.status,200);
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const engineer = await login('engineer');
  const support = await login('support');
  function post(route: string, value: object, cookie = engineer) {
    return fetch(url+route,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(value)});
  }
  const analysis = await post('/source-analysis',{project:'library-runtime'});
  assert.equal(analysis.status,200);
  const report = await analysis.json();
  assert.ok(report.effects.some((effect: {label:string})=>effect.label==='sql:write:reservations'));
  assert.ok(report.effects.some((effect: {label:string})=>effect.label==='sql:write:pickup_queue'));
  assert.equal((await post('/source-analysis/transfer',{project:'library-runtime',draft:report.manifest})).status,400);
  assert.equal((await post('/source-analysis/transfer',{project:'library-runtime',draft:report.manifest,confirmClaim:true},support)).status,404);
  const exercised = await post('/source-analysis/transfer',{project:'library-runtime',draft:report.manifest,confirmClaim:true});
  const transfer = await exercised.json();
  assert.equal(exercised.status,200,JSON.stringify(transfer));
  assert.equal(transfer.finding,'Regression');
  assert.equal(transfer.sourceOnly,'Unresolved comparison');
  assert.deepEqual(transfer.candidate.cases.find((item:{schedule:string})=>item.schedule==='saved').counts,{reservation:1,pickup:2});
  assert.equal(transfer.clauses.find((clause:{effect:string})=>clause.effect==='reservation').status,'Supported in tested cases');
  assert.equal(transfer.clauses.find((clause:{effect:string})=>clause.effect==='pickup').status,'Refuted');

  const trace = structuredClone(transfer.sampleOtlp);
  trace.resourceSpans[0].scopeSpans[0].spans[0].name = 'PRIVATE-BUILD03-TRACE-TEST';
  const imported = await post('/trace-import',{trace:JSON.stringify(trace)});
  assert.equal(imported.status,200);
  const projection = await imported.json();
  assert.equal(projection.durability,'unknown');
  assert.doesNotMatch(JSON.stringify(projection),/PRIVATE-BUILD03-TRACE-TEST/);
  assert.equal((await post('/trace-import',{trace},support)).status,404);
  for (const path of ['/alignment.js','/replay.js']) {
    const response = await fetch(url+path);
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type')!,/text\/javascript/);
  }
  assert.equal((await fetch(url+'/fonts/inter.woff2')).headers.get('content-type'),'font/woff2');
  assert.equal((await fetch(url+'/src/server.ts')).status,401);
  if (process.env.BUILD03_EVIDENCE==='1') {
    mkdirSync('docs/evidence/build03',{recursive:true});
    writeFileSync('docs/evidence/build03/library-transfer.json',JSON.stringify({
      ...transfer,sampleOtlp:undefined
    },null,2)+'\n');
    writeFileSync('docs/evidence/build03/library-observed-otlp.json',JSON.stringify(transfer.sampleOtlp,null,2)+'\n');
  }
});
