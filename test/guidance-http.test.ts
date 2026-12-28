import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.ts';

test('operator can discover actual Cooked pickup guidance without trusting its meaning', {skip:!existsSync(join(process.env.COOKED_SOURCE_DIR ?? '.local/cooked-clean','src/app/api/pickup/route.ts'))}, async () => {
  const dir=mkdtempSync(join(tmpdir(),'atc-guidance-http-'));
  const app=createApp(dir);
  try {
    const url=await app.listen();
    const login=await fetch(url+'/sessions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({account:'engineer'})});
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    const response=await fetch(url+'/source-analysis',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({project:'cooked'})});
    assert.equal(response.status,200);
    const report=await response.json() as {guidance:{text:string;classification:string;review:string}[]};
    const candidate=report.guidance.find(item=>item.text==='Pickup service unavailable. Please try again.');
    assert.equal(candidate?.classification,'INFERRED');
    assert.equal(candidate?.review,'awaiting review');
    const saved=await fetch(url+'/guidance-reviews',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({project:'cooked',candidate,decision:'defer',interpretation:'Check the pickup request before retrying.'})});
    assert.equal(saved.status,201);
    const list=await fetch(url+'/guidance-reviews?project=cooked',{headers:{cookie}});
    assert.equal(list.status,200);
    assert.equal(((await list.json()) as {reviews:{decision:string}[]}).reviews[0].decision,'defer');
    const stale=await fetch(url+'/guidance-reviews',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({project:'cooked',candidate:{...candidate,revision:'changed'},decision:'confirm',interpretation:'One ticket.'})});
    assert.equal(stale.status,409);
    const student=await fetch(url+'/sessions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({account:'student'})});
    const studentCookie=student.headers.get('set-cookie')!.split(';')[0];
    assert.equal((await fetch(url+'/guidance-reviews?project=cooked',{headers:{cookie:studentCookie}})).status,404);
  } finally { await app.close(); rmSync(dir,{recursive:true,force:true}); }
});
