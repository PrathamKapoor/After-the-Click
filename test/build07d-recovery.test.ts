import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname,join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server.ts';

async function openWorkspace(dir:string,cookedSnapshot=join(dir,'missing-cooked')) {
  const app=createApp(dir,Date.now,undefined,{cookedSnapshot});
  const started=await app.listen();
  let cookie='';
  const call=(path:string,input?:object)=>fetch(started+path,{method:input?'POST':'GET',headers:{cookie,'content-type':'application/json'},
    body:input?JSON.stringify(input):undefined});
  const login=await call('/sessions',{account:'engineer'});
  assert.equal(login.status,200);
  cookie=login.headers.get('set-cookie')!.split(';')[0];
  return {app,call};
}

test('two empty workspaces start independently and report the missing external prerequisite',async t=>{
  const base=mkdtempSync(join(tmpdir(),'atc-07d-isolated-'));
  const [left,right]=await Promise.all([openWorkspace(join(base,'left')),openWorkspace(join(base,'right'))]);
  t.after(async()=>{await Promise.all([left.app.close(),right.app.close()]);rmSync(base,{recursive:true,force:true});});
  for (const side of [left,right]) {
    assert.equal((await side.call('/health')).status,200);
    assert.deepEqual(await (await side.call('/cooked/runs')).json(),{runs:[]});
    const blocked=await side.call('/source-analysis',{project:'cooked'});
    assert.equal(blocked.status,503);
    assert.match((await blocked.json()).error,/cooked-prepare\.mjs/);
  }
  const claim=await (await left.call('/claims/confirm',{workflow:'workshop',effects:['booking'],schedules:['saved']})).json();
  const submitted=await left.call('/comparisons',{baseline:'B',candidate:'C',claim:claim.id,key:'independent',schedules:['saved'],repeats:1});
  assert.equal(submitted.status,201);
  const {id}=await submitted.json();
  assert.equal((await right.call('/comparisons/'+id)).status,404);
  assert.equal((await right.call('/comparisons',{baseline:'B',candidate:'C',claim:claim.id,key:'independent',schedules:['saved'],repeats:1})).status,409);
});

const supplied=process.env.COOKED_SOURCE_DIR ?? '.local/cooked-clean';
test('source discovery works without a receipt while the collector and export fail closed', {
  skip:!existsSync(join(supplied,'src/app/api/pickup/route.ts'))
},async t=>{
  const base=mkdtempSync(join(tmpdir(),'atc-07d-unprepared-'));
  const snapshot=join(base,'source');
  const files=JSON.parse(readFileSync('scripts/cooked-source-manifest.json','utf8').replace(/^\uFEFF/,''));
  for(const name of Object.keys(files)) {
    const destination=join(snapshot,name);
    mkdirSync(dirname(destination),{recursive:true});
    cpSync(join(supplied,name),destination);
  }
  const {app,call}=await openWorkspace(join(base,'workspace'),snapshot);
  t.after(async()=>{await app.close();rmSync(base,{recursive:true,force:true});});
  const discovery=await call('/source-analysis',{project:'cooked'});
  assert.equal(discovery.status,200);
  const candidate=(await discovery.json()).guidance.find((item:{text:string})=>item.text==='Pickup service unavailable. Please try again.');
  const guidance=await call('/guidance-reviews',{project:'cooked',candidate,decision:'confirm',scenario:'saved-response-lost',
    interpretation:'Check one terminal ticket for the same request.',obligations:[{id:'one-ticket',semanticVersion:'v1',effect:'ticket',
      predicate:'eq',value:1,unit:'tickets',evidenceRequirements:['cooked-sqlite-v1']}]});
  assert.equal(guidance.status,201);
  const approval=await call('/cooked/reviews',{guidanceReviewId:(await guidance.json()).id,confirmed:true,
    baseline:'authentic-9016008',candidate:'seeded-mutant'});
  assert.equal(approval.status,201);
  const started=await call(`/cooked/reviews/${(await approval.json()).id}/run`,{background:true});
  assert.equal(started.status,202);
  const path='/cooked/runs/'+(await started.json()).id;
  const checked=await call(path);
  assert.equal(checked.status,200);
  const result=await checked.json();
  assert.equal(result.status,'incomplete');
  assert.match(result.reason,/receipt is missing/);
  assert.equal('finding' in result,false);
  assert.equal((await call(path+'/export')).status,409);
});
