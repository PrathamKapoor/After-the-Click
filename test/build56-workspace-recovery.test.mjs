import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {executeApprovedReconciliation} from '../scripts/reconcile-cancelled.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
const origin='http://localhost:4174';

async function session(t){
  const dir=mkdtempSync(join(tmpdir(),'b56-api-')),file=join(dir,'workspace.sqlite');
  const config={environment:{databaseUrl:'sqlite-local://build56',publicOrigin:origin,googleClientId:'test',googleClientSecret:'test',authSecret:'local-synthetic-fixture-credential-01234567890123',allowTestPasswordAuth:true,rateLimitEnabled:false},databaseConfig:{sqliteFile:file}};
  let setup=createAuthSetup(config);assert.ok(setup.available);await initializeAuthStorage(setup);
  const response=await setup.auth.handler(new Request(origin+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'build56@example.com',name:'Test 56',password:'Sample-pass-56!'})}));assert.equal(response.status,200);
  const cookie=response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  const request=(path,body,method)=>handleWorkspaceRequest(setup,new Request(origin+'/api/workspace'+path,{method:method??(body?'POST':'GET'),headers:{'content-type':'application/json',cookie},body:body?JSON.stringify(body):undefined}));
  const api=async(...args)=>{const r=await request(...args);assert.ok(r.ok,String(r.status)+' '+args[0]);return r.json();};
  const ws=(await api('/overview')).workspaces[0].id;
  const pid=(await api('/workspaces/'+ws+'/projects',{name:'B56 recovery'})).id;const base='/projects/'+pid;
  await api(base+'/source',{origin:'upload',files:[{path:'server.js',content:"app.post('/bookings', handler);"}]});const snapshot=await api(base+'/source');
  await api(base+'/obligations',{snapshotId:snapshot.id});const oid=(await api(base+'/obligations')).obligations.find(v=>v.kind==='at_most_once').id;
  await api(base+'/obligations/'+oid,{decision:'approved'});
  // Explicitly labelled sample; runner leased, never executes external code.
  const old=process.env.ATC_SAMPLE_PROJECT;process.env.ATC_SAMPLE_PROJECT=pid;
  t.after(async()=>{old===undefined?delete process.env.ATC_SAMPLE_PROJECT:process.env.ATC_SAMPLE_PROJECT=old;await setup.db.destroy();rmSync(dir,{recursive:true,force:true});});
  const run=async()=>base+'/investigation-runs/'+(await api(base+'/investigation-runs',{obligationId:oid,budgetCents:0})).id;
  const token=(await api(base+'/runners',{capabilities:['node']})).token;
  const runner=async(path,body)=>{const r=await handleRunnerRequest(setup,new Request(origin+'/api/runner'+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)}));assert.equal(r.status,200);return r.json();};
  const native=fn=>{const d=new DatabaseSync(file);try{return fn(d);}finally{d.close();}};
  const readRunner=async path=>{const r=await handleRunnerRequest(setup,new Request(origin+'/api/runner'+path,{headers:{authorization:'Bearer '+token}}));assert.equal(r.status,200);return r.json();};
  return {api,request,run,runner,readRunner,native,dir,snapshot,base,reopen:async()=>{await setup.db.destroy();setup=createAuthSetup(config);await initializeAuthStorage(setup);}};
}
test('authorized API: interrupted predispatch transaction retains original budget and single recoverable start across DB reopen',async t=>{
  const s=await session(t),route=await s.run();s.native(d=>d.exec("CREATE TRIGGER b56_pause BEFORE INSERT ON execution_jobs BEGIN SELECT RAISE(ABORT,'synthetic outbox fault'); END"));
  const failed=await s.request(route+'/advance',{});assert.ok(failed.status>=400);
  const pre=await s.api(route);assert.equal(pre.spent_steps,0);assert.equal(JSON.parse(pre.checkpoint).phase,'start');assert.equal(pre.adaptiveState.attempts.used,0);
  assert.equal(s.native(d=>d.prepare('SELECT count(*) n FROM execution_jobs').get().n),0);
  s.native(d=>d.exec('DROP TRIGGER b56_pause'));await s.reopen();
  const next=await s.api(route+'/advance',{});assert.equal(next.status,'awaiting_runner');
  const state=await s.api(route);assert.equal(state.spent_steps,1);assert.equal(state.adaptiveState.attempts.used,1);
  await s.api(route+'/advance',{});assert.equal((await s.api(route)).spent_steps,1);
  assert.equal(s.native(d=>d.prepare('SELECT count(*) n FROM execution_jobs').get().n),1);
});
test('authorized runner API: unswept expired heartbeat and completion fail closed; concurrent polls cannot lease a second job for the same worker',async t=>{
  const s=await session(t);const r1=await s.run(),r2=await s.run();await s.api(r1+'/advance',{});await s.api(r2+'/advance',{});
  const leases=await Promise.all(Array.from({length:4},()=>s.runner('/poll',{})));
  const leased=leases.flatMap(o=>o.lease?[o.lease]:[]);assert.equal(leased.length,1);
  const age=id=>s.native(d=>d.prepare('UPDATE execution_jobs SET heartbeat_at=? WHERE id=?').run(new Date(Date.now()-150000).toISOString(),id));
  age(leased[0].id);
  assert.equal((await s.runner('/jobs/'+leased[0].id+'/complete',{leaseId:leased[0].leaseId,ok:true,result:{synthetic:true},evidence:[]})).accepted,false);
  const next=(await s.runner('/poll',{})).lease;assert.ok(next);assert.notEqual(next.id,leased[0].id);age(next.id);
  assert.equal((await s.runner('/poll',{progress:{jobId:next.id,leaseId:next.leaseId}})).status,'failed');
  const states=s.native(d=>d.prepare('SELECT status FROM execution_jobs ORDER BY id').all());assert.ok(states.every(x=>x.status==='failed'));assert.equal((await s.runner('/poll',{})).lease,null);
  assert.equal((await s.api(r1+'/advance',{})).verdict,'unresolved');assert.equal((await s.api(r2+'/advance',{})).verdict,'unresolved');
});

test('actual generic expired run: separately approved original SQLite reader observes a committed HTTP booking without reviving the verdict',async t=>{
  const s=await session(t),file=join(s.dir,'probe.db'),script='fixtures/retry-probe-target.mjs',digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  await s.api(s.base+'/bindings',{revisionDigest:s.snapshot.digest,repositoryRef:'local/synthetic-bookings',runnerSelection:'local',startupManifest:JSON.stringify(['node',script]),readinessCheck:'process-exit',authorizedEndpoints:JSON.stringify(['POST /bookings']),collectorConfig:JSON.stringify({version:1,scriptSha256:digest(readFileSync(script)),sqlite:{file,table:'bookings',idColumn:'id',correlationColumn:'correlation_key',fresh:true}}),cleanupProcedure:'remove isolated test directory',runtimeBudgetMs:9000,consent:true});
  const run=await s.run();await s.api(run+'/advance',{});const {lease}=await s.runner('/poll',{}),argv=lease.manifest.steps[0].argv;
  assert.ok(argv[1].endsWith('retry-probe-target.mjs'));assert.equal(digest(readFileSync(argv[1])),digest(readFileSync(script)));
  const executed=spawnSync(process.execPath,argv.slice(1),{env:{ATC_WORK_DIR:s.dir},stdio:'ignore',timeout:12000});assert.equal(executed.status,0);
  // Drop the completion packet. Age only the persisted lease; the original
  // successful application stdout is deliberately never ingested.
  s.native(db=>db.prepare('UPDATE execution_jobs SET heartbeat_at=? WHERE id=?').run(new Date(Date.now()-150000).toISOString(),lease.id));
  assert.equal((await s.runner('/poll',{progress:{jobId:lease.id,leaseId:lease.leaseId}})).status,'failed');
  assert.equal((await s.api(run+'/advance',{})).verdict,'unresolved');
  const before=await s.api(run+'/cancellation-receipt');assert.equal(before.status,'lease-expired');assert.equal(before.cancelRequested,false);assert.equal(before.durableTargetEffect,'unknown');
  assert.deepEqual(before.availableCollectors.map(c=>c.collectorId),['sqlite']);
  assert.equal((await s.request(run+'/reconciliation',{collectorId:'sqlite'})).status,400);
  const approval=await s.api(run+'/reconciliation',{collectorId:'sqlite',consent:true});const scoped=await s.readRunner('/reconciliations/'+approval.id);
  assert.equal(executeApprovedReconciliation(scoped,{env:{}}).status,'unavailable');
  const receipt=executeApprovedReconciliation(scoped,{env:{ATC_ALLOWED_RECONCILIATION_SQLITE_PATHS:JSON.stringify([file])}});
  assert.equal(receipt.recordIds.length,1);assert.equal((await s.runner('/reconciliations/'+approval.id+'/receipt',receipt)).accepted,true);
  assert.equal((await s.runner('/reconciliations/'+approval.id+'/receipt',receipt)).accepted,false);
  const after=await s.api(run+'/cancellation-receipt');assert.equal(after.durableTargetEffect,'observed');assert.equal(after.reconciliations[0].receipt.rowCount,1);assert.equal(after.rollbackGuaranteed,false);
  const detail=await s.api(run);assert.equal(detail.currentVerdict,'unresolved');assert.equal(detail.receipts.length,0);assert.equal(detail.findings.length,0);
  assert.equal(s.native(db=>db.prepare('SELECT count(*) n FROM execution_jobs').get().n),1);
  // Same-revision replacement plus a matching new digest cannot supply the
  // original queue receipt. A runner-authored failure string also cannot
  // create the control-plane expiry stamp.
  s.native(db=>{const row=db.prepare('SELECT manifest FROM execution_jobs WHERE id=?').get(lease.id),body=JSON.parse(row.manifest);body.scenario='ordinary';const changed=JSON.stringify(body);db.prepare('UPDATE execution_jobs SET manifest=?,manifest_digest=? WHERE id=?').run(changed,digest(changed),lease.id);});
  assert.equal((await s.request(run+'/cancellation-receipt')).status,400);
  const ordinary=await s.run();await s.api(ordinary+'/advance',{});const second=(await s.runner('/poll',{})).lease;
  await s.runner('/jobs/'+second.id+'/complete',{leaseId:second.leaseId,ok:false,failure:'Runner lease expired; external outcome may be ambiguous. Explicit review required.'});
  await s.api(ordinary+'/advance',{});assert.equal((await s.request(ordinary+'/cancellation-receipt')).status,400);
});
