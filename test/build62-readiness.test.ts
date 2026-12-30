import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeReadyHandler,healthHandler,probeDisposableStorage,createAdmissionBudget} from '../src/release-readiness.ts';
import {authEnvironmentFrom} from '../src/platform/server-env.ts';
import {createAuthSetup,buildAuthOptions} from '../src/platform/auth.ts';
import {createWorkspaceDb} from '../src/platform/db.ts';
const req=new Request('http://localhost/api/ready');
test('actual disposable disk SQLite independent readback and cleanup',()=>{
 const root=mkdtempSync(join(tmpdir(),'atc-ready-test-'));
 try {
  assert.equal(probeDisposableStorage(root),true); assert.deepEqual(readdirSync(root),[]);
  assert.equal(probeDisposableStorage(join(root,'absent')),false);
 } finally {rmSync(root,{recursive:true,force:true});}
});
test('separate liveness and readiness, capped probe age and redacted failure',async()=>{
 let time=0,checks=0,available=true;
 const ready=makeReadyHandler(()=>{checks++;if(!available)throw Error('/host/SENSITIVE');return true;},()=>time);
 assert.equal(healthHandler(req).status,200);
 assert.equal(ready(req).status,200);
 available=false; time=4999;assert.equal(ready(req).status,200); assert.equal(checks,1);
 time=5000;const fail=ready(req);assert.equal(fail.status,503);assert.doesNotMatch(await fail.text(),/SENSITIVE|\/host/);
 assert.equal(checks,2); assert.equal(healthHandler(req).status,200);
 available=true;time=10000;assert.equal(ready(req).status,200);
 assert.equal(ready(new Request(req,{method:'POST'})).status,405);
});
test('monotonic per-instance budget refuses excess and resumes after replenishment',()=>{
 let now=0; const budget=createAdmissionBudget(2,1000,()=>now);
 assert.equal(budget.take(),true);assert.equal(budget.take(),true);assert.equal(budget.take(),false);
 now=-999;assert.equal(budget.take(),false);now=499;assert.equal(budget.take(),false);
 now=500;assert.equal(budget.take(),true);assert.equal(budget.take(),false);
 now=1500;assert.equal(budget.take(),true);assert.equal(budget.take(),true);assert.equal(budget.take(),false);
});
test('preview uses exact production HTTPS scope and does not trust loopback or SQLite',async()=>{
 assert.equal(authEnvironmentFrom({VERCEL_ENV:'preview'}).secureCookies,true);
 assert.equal(authEnvironmentFrom({VERCEL_ENV:'production'}).secureCookies,true);
 const {db}=createWorkspaceDb({sqliteFile:':memory:'});
 try {
  const config=buildAuthOptions({db,engine:'sqlite',googleClientId:'client',googleClientSecret:'secret',publicOrigin:'https://judge.invalid',secureCookies:true});
  assert.deepEqual(config.trustedOrigins,['https://judge.invalid']);
  assert.equal(createAuthSetup({environment:{databaseUrl:'sqlite-memory://bad',googleClientId:'client',googleClientSecret:'secret',authSecret:'synthetic-secret-012345678901234567890123456789',publicOrigin:'https://judge.invalid',secureCookies:true}}).available,false);
 } finally {await db.destroy();}
});
