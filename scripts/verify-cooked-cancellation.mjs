import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../src/server.ts';

const [snapshot, output] = process.argv.slice(2).map(value=>resolve(value));
assert.ok(output, 'Pass the verified prepared snapshot and a new output file.');
const dir=await mkdtemp(join(tmpdir(),'atc-cancel-check-'));
const originalTmp=[process.env.TEMP,process.env.TMP,process.env.TMPDIR];
process.env.TEMP=process.env.TMP=process.env.TMPDIR=dir;
let server;
async function open() {
  server=createApp(join(dir,'workspace'),Date.now,undefined,{cookedSnapshot:snapshot});
  const origin=await server.listen();
  async function login(account) {
    const start=await fetch(origin+'/sessions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({account})});
    assert.equal(start.status,200);
    const cookie=start.headers.get('set-cookie').split(';')[0];
    return async (path,input) => {
      const response=await fetch(origin+path,{method:input?'POST':'GET',headers:{cookie,'content-type':'application/json'},
        body:input?JSON.stringify(input):undefined,signal:AbortSignal.timeout(20_000)});
      return [response.status,await response.json()];
    };
  }
  return { engineer:await login('engineer'), student:await login('student') };
}
async function awaitRun(call,path,predicate,timeout=360_000) {
  const until=Date.now()+timeout;
  while(Date.now()<until) {
    const [code,body]=await call(path);
    assert.equal(code,200);
    if(predicate(body))return body;
    assert.equal(body.status,'running',body.reason);
    await delay(200);
  }
  throw new Error('Cooked run timed out while waiting for '+path);
}
try {
  let {engineer,student}=await open();
  const [sourceCode,report]=await engineer('/source-analysis',{project:'cooked'});
  assert.equal(sourceCode,200);
  const candidate=report.guidance.find(row=>row.text==='Pickup service unavailable. Please try again.');
  assert.ok(candidate);
  const [reviewCode,review]=await engineer('/guidance-reviews',{candidate,project:'cooked',decision:'confirm',scenario:'saved-response-lost',
    interpretation:'For a withheld success, retry once with the same request ID and check that there is at most one ticket.',
    obligations:[{id:'stable-ticket',effect:'ticket',semanticVersion:'1',predicate:'lte',value:1,unit:'tickets',evidenceRequirements:['cooked-sqlite-v1']}]});
  assert.equal(reviewCode,201);
  const [bindCode,bound]=await engineer('/cooked/reviews',{guidanceReviewId:review.id,baseline:'authentic-9016008',candidate:'seeded-mutant',confirmed:true});
  assert.equal(bindCode,201);
  const launch=`/cooked/reviews/${bound.id}/run`;
  const [firstStatus,first]=await engineer(launch,{background:true});
  assert.equal(firstStatus,202);
  const firstPath='/cooked/runs/'+first.id;
  await awaitRun(engineer,firstPath,row=>row.phase==='boot');
  assert.ok([403,404].includes((await student(firstPath))[0]));
  assert.equal((await engineer(firstPath+'/cancel',{}))[0],202);
  const cancelled=await awaitRun(engineer,firstPath,row=>row.status==='incomplete',60_000);
  assert.match(cancelled.reason,/cancelled/i);
  assert.equal((await engineer(firstPath+'/export'))[0],409);
  assert.deepEqual((await readdir(dir)).filter(name=>name.startsWith('atc-cooked-')),[]);
  console.log('Cancelled a live Cooked process at boot, rejected export and verified transient directory cleanup.');
  await server.close();
  ({engineer}=await open());
  assert.equal((await engineer(firstPath))[1].status,'incomplete');
  const [restartStatus,restart]=await engineer(launch,{background:true});
  assert.equal(restartStatus,202);
  assert.notEqual(restart.id,first.id);
  const recovered=await awaitRun(engineer,'/cooked/runs/'+restart.id,row=>row.status==='complete');
  assert.equal(recovered.finding,'Regression');
  assert.deepEqual((await readdir(dir)).filter(name=>name.startsWith('atc-cooked-')),[]);
  await writeFile(output,JSON.stringify({cancelledPhase:'boot',deniedStudent:true,exportStatus:409,cleanup:true,
    persistedAfterRestart:'incomplete',freshRecovery:{finding:recovered.finding,elapsedMs:recovered.elapsedMs}},null,2)+'\n',{flag:'wx'});
  console.log('Fresh collection after restart completed with a separate identifier and the seeded regression.');
} finally {
  if(server)await server.close();
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:500});
  for (const [index,key] of ['TEMP','TMP','TMPDIR'].entries()) {
    if (originalTmp[index]===undefined) delete process.env[key];
    else process.env[key]=originalTmp[index];
  }
}
