import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fork,spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {initAdaptive,statusAdaptive,advanceAdaptive} from '../scripts/durable-adaptive.mjs';

const cli=resolve('scripts/atc-adaptive.mjs'), childScript=resolve('test/support/b56-crash-worker.mjs');
function directories(t){const root=mkdtempSync(join(realpathSync(tmpdir()),'atc-56-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return n=>join(root,n);}
function invoke(cmd,dir,...args){const r=spawnSync(process.execPath,[cli,cmd,dir,...args,'--json'],{encoding:'utf8',timeout:15000});assert.equal(r.error,undefined);return {exit:r.status,...JSON.parse(r.stdout||r.stderr)};}
// Approval deadlines are a policy boundary, not a process-startup benchmark.
function invokeAt(at,cmd,dir,...args){
  const clock='data:text/javascript,'+encodeURIComponent('let time='+at+';Date.now=()=>time++;');
  const r=spawnSync(process.execPath,['--import',clock,cli,cmd,dir,...args,'--json'],{encoding:'utf8',timeout:15000});
  assert.equal(r.error,undefined);
  return {exit:r.status,...JSON.parse(r.stdout||r.stderr)};
}
function physical(dir){const d=new DatabaseSync(join(dir,'target.sqlite'),{readOnly:true});try{return Object.fromEntries(['attempts','records','terminal'].map(t=>[t,d.prepare('SELECT COUNT(*) n FROM '+t).get().n]));}finally{d.close();}}
async function parked(t,dir,point){
  const cp=fork(childScript,[dir,point],{stdio:['ignore','ignore','pipe','ipc']});t.after(()=>{if(cp.exitCode===null&&cp.signalCode===null)cp.kill('SIGKILL');});
  const racers=[once(cp,'message').then(([m])=>m),once(cp,'exit').then(([c,s])=>{throw Error('Worker exited before barrier: '+c+' '+s);})];
  const m=await Promise.race(racers);assert.equal(m.point,point);
  return {kill:async()=>{const done=once(cp,'exit');cp.kill('SIGKILL');await done;},release:async()=>{const done=once(cp,'exit');cp.send('release');await done;}};
}
async function waitForLeaseExpired(dir){
  // Poll the committed state until real time has passed the lease expiry,
  // re-reading status each iteration so a delayed scheduler wakeup under load
  // cannot cause us to assert before the lease is truly expired. This replaces
  // a single blind wall-clock sleep with synchronization on committed state.
  const bound=Date.now()+15000;
  for(;;){
    const s=statusAdaptive(dir);
    const expires=Number(s.lease.expiresAtMs||0);
    if(Date.now()>=expires) return;
    if(Date.now()>bound) throw Error('Lease did not expire within the bound.');
    await sleep(25);
  }
}
const initialize=(dir,mode='healthy',options={})=>initAdaptive(dir,mode,{approve:true,leaseMs:600,maxReads:4,maxMs:10000,...options});
const rows=(dir,statement,...args)=>{const d=new DatabaseSync(join(dir,'plan.sqlite'));try{return d.prepare(statement).all(...args);}finally{d.close();}};
test('public CLI: one fixed approved retry pair, healthy/duplicate/conflict scope and receipt denominators',t=>{
  const path=directories(t);
  for(const [mode,current,code,count] of [['healthy','supported',0,1],['duplicate','contradicted',10,2],['conflict','unresolved',11,1]]){
    const d=path(mode);assert.equal(invoke('init',d,'--fixture',mode,'--approve-local-synthetic').exit,0);
    const one=invoke('run',d);assert.equal(one.exit,code);assert.equal(one.currentVerdict,current);assert.equal(one.attempts.used,1);assert.equal(one.collectionRounds.used,1);assert.equal(one.evidenceIds.length,mode==='conflict'?2:1);
    assert.deepEqual(physical(d),{attempts:2,records:count,terminal:1});assert.deepEqual(invoke('status',d).decisions,one.decisions);
    assert.equal(invoke('init',d,'--fixture',mode,'--approve-local-synthetic').exit,2);
  }
});
test('actual process death before dispatch: no target attempt, one reservation, refusal to replay and bounded abstention', {timeout:15000}, async t=>{
  const d=directories(t)('before');initialize(d,'healthy',{maxReads:2});
  const w=await parked(t,d,'afterIntent');await w.kill();assert.equal(physical(d).attempts,0);
  await waitForLeaseExpired(d);const r=invoke('run',d);assert.equal(r.exit,11);assert.equal(r.phase,'exhausted');assert.equal(r.attempts.used,1);assert.equal(r.collectionRounds.used,2);assert.deepEqual(physical(d),{attempts:0,records:0,terminal:0});
});
test('actual process death after durable effect before acknowledgment: read original run, never send again', {timeout:15000},async t=>{
  const d=directories(t)('after');initialize(d,'duplicate');const w=await parked(t,d,'afterEffect');
  assert.deepEqual(physical(d),{attempts:2,records:2,terminal:1});await w.kill();await waitForLeaseExpired(d);
  const r=invoke('run',d);assert.equal(r.exit,10);assert.equal(r.phase,'complete');assert.equal(r.attempts.used,1);assert.equal(r.collectionRounds.used,1);assert.equal(physical(d).attempts,2);
});
test('competing fresh processes on same plan and target create exactly one intent, publication, and terminal decision',{timeout:15000},async t=>{
  const d=directories(t)('race');initialize(d);
  const outputs=await Promise.all(Array.from({length:3},()=>new Promise((resolveP,reject)=>{const cp=spawn(process.execPath,[cli,'run',d]);let out='',err='';cp.stdout.on('data',x=>out+=x);cp.stderr.on('data',x=>err+=x);cp.on('error',reject);cp.on('exit',c=>c===0?resolveP(JSON.parse(out)):reject(Error('exit '+c+': '+err+out)));})));
  assert.ok(outputs.every(o=>o.currentVerdict==='supported'));const state=invoke('status',d);
  assert.deepEqual(physical(d),{attempts:2,records:1,terminal:1});assert.equal(state.decisions.filter(e=>e.kind==='dispatch-reserved').length,1);assert.equal(state.decisions.filter(e=>e.kind==='evaluated').length,1);
});
test('crash during collection: recreated DB handles, persisted charged read round, no second side effect',{timeout:15000},async t=>{
  const d=directories(t)('collect');initialize(d);await advanceAdaptive(d);
  const w=await parked(t,d,'afterCollection');await w.kill();await waitForLeaseExpired(d);const r=invoke('run',d);
  assert.equal(r.exit,0);assert.equal(r.attempts.used,1);assert.equal(r.collectionRounds.used,2);assert.equal(physical(d).attempts,2);
});
test('crash after verdict: verdict and receipt publication were atomic; new process performs no work',{timeout:15000},async t=>{
  const d=directories(t)('verdict');initialize(d);await advanceAdaptive(d);const w=await parked(t,d,'afterVerdict');await w.kill();
  const before=invoke('status',d);const after=invoke('run',d);assert.deepEqual(after,before);assert.equal(after.evidenceIds.length,1);assert.equal(physical(d).attempts,2);
});
test('cancel after effect but before acknowledgement fences delayed completion without claiming rollback',{timeout:15000},async t=>{
  const d=directories(t)('cancel');initialize(d);const w=await parked(t,d,'afterEffect');
  assert.equal(invoke('cancel',d).phase,'cancelled');await w.release();
  const r=invoke('resume',d);assert.equal(r.phase,'cancelled');assert.deepEqual(r.evidenceIds,[]);assert.equal(r.recordedVerdict,null);assert.equal(physical(d).records,1);assert.equal(r.collectionRounds.used,0);
});
test('late publication after lease expiry loses to new reader; the pre-reserved charge is not refunded',{timeout:15000},async t=>{
  const d=directories(t)('stale');initialize(d);await advanceAdaptive(d);const w=await parked(t,d,'afterCollection');
  await waitForLeaseExpired(d);const winner=invoke('run',d);await w.release();const after=invoke('status',d);
  assert.equal(winner.currentVerdict,'supported');assert.equal(after.collectionRounds.used,2);
  assert.equal(after.decisions.filter(x=>x.kind==='evaluated').length,1);assert.deepEqual(after.decisions,winner.decisions);
});
test('withheld source requires exact new consent, sticky deadline/budget; unknown still not safe',t=>{
  const d=directories(t)('pending');initialize(d,'withheld');const start=Date.parse(statusAdaptive(d).deadline)-10000;const s=invokeAt(start+100,'run',d);assert.equal(s.phase,'approval-required');assert.equal(s.exit,11);assert.equal(s.collectionRounds.used,0);assert.equal(physical(d).records,1);
  assert.equal(invokeAt(start+250,'approve-source',d,'--source','mirror','--approve-local-synthetic').exit,2);
  assert.equal(invokeAt(start+400,'approve-source',d,'--source','primary','--approve-local-synthetic').phase,'reconcile');
  const r=invokeAt(start+600,'run',d);assert.equal(r.exit,0);assert.equal(r.deadline,s.deadline);assert.equal(r.attempts.used,1);assert.equal(r.collectionRounds.used,1);
});
test('delayed worker: readback waits for both durable boundary and correlation; worker drains queue once',async t=>{
  const d=directories(t)('wait');initialize(d,'delayed');await advanceAdaptive(d);const waiting=await advanceAdaptive(d);assert.equal(waiting.decision,'bounded-wait');assert.equal(waiting.currentVerdict,'unresolved');assert.equal(physical(d).records,0);
  assert.equal(invoke('worker',d,'--approve-local-synthetic').currentVerdict,'unresolved');
  const r=invoke('run',d);assert.equal(r.exit,0);assert.equal(r.collectionRounds.used,2);assert.equal(physical(d).attempts,2);
});
test('original receipt anchor rejects withdrawn, deleted and changed-and-rehashed bytes on fresh status',async t=>{
  const path=directories(t);
  for(const command of ['withdraw','delete','rehash']){
    const d=path(command);initialize(d);assert.equal(invoke('run',d).exit,0);
    const receipt=rows(d,'SELECT * FROM observations')[0];
    if(command==='withdraw')rows(d,'UPDATE observations SET withdrawn=1');
    else if(command==='delete')rows(d,'DELETE FROM observations');
    else{const v=JSON.parse(receipt.payload);v.recordedAt=new Date(Date.now()+1000).toISOString();const payload=JSON.stringify(v);rows(d,'UPDATE observations SET payload=?,digest=?',payload,createHash('sha256').update(payload).digest('hex'));}
    const r=invoke('status',d);assert.equal(r.exit,11);assert.equal(r.recordedVerdict,'supported');assert.equal(r.recordedEvidenceVerifiable,false);assert.equal(r.currentVerdict,'unresolved');assert.equal(r.decision,'revalidate-evidence');assert.match(r.reasons[0],/historical.*unresolved/i);
  }
});
test('one immutable deadline across restart, no work when expired, fresh isolation requires a separate approval',async t=>{
  const path=directories(t),d=path('expired');initialize(d,'healthy',{maxMs:200});await sleep(240);assert.equal(invoke('resume',d).phase,'exhausted');assert.equal(physical(d).attempts,0);
  const other=path('other');assert.equal(invoke('init',other,'--fixture','healthy').exit,2);initialize(other);
  assert.notEqual(invoke('status',d).runId,invoke('status',other).runId);
});

test('CLI fresh isolated run requires distinct new budget approval and preserves old fault and its receipts',t=>{
  const path=directories(t),first=path('original'),second=path('new');assert.equal(invoke('init',first,'--fixture','duplicate','--approve-local-synthetic','--max-reads','2','--max-ms','25000').exit,0);
  assert.equal(invoke('rerun',first,'--new',second,'--approve-local-synthetic').exit,2);
  const old=invoke('run',first);assert.equal(old.exit,10);assert.equal(old.collectionRounds.max,2);
  assert.equal(invoke('rerun',first,'--new',join(first,'nested'),'--approve-local-synthetic').exit,2);
  assert.equal(invoke('rerun',first,'--new',second).exit,2);
  const start=invoke('rerun',first,'--new',second,'--approve-local-synthetic');
  assert.equal(start.exit,0);assert.equal(start.parent.runId,old.runId);assert.equal(start.parent.approval,old.approvalDigest);assert.notEqual(start.runId,old.runId);
  assert.equal(start.collectionRounds.used,0);assert.equal(start.collectionRounds.max,2);
  const again=invoke('run',second);assert.equal(again.exit,10);assert.equal(again.attempts.used,1);
  assert.deepEqual(invoke('status',first),old);
});

test('cancel between physical submissions prevents the second attempt and never calls the partial write a verdict',{timeout:15000},async t=>{
  const d=directories(t)('torn');initialize(d);const w=await parked(t,d,'afterSubmission');
  assert.deepEqual(physical(d),{attempts:1,records:1,terminal:0});assert.equal(invoke('cancel',d).phase,'cancelled');
  await w.release();assert.deepEqual(physical(d),{attempts:1,records:1,terminal:0});
  const view=invoke('run',d);assert.equal(view.exit,11);assert.equal(view.recordedVerdict,null);assert.deepEqual(view.evidenceIds,[]);
});

test('contended target writes recheck authority after lock acquisition: no physical writes after acknowledged cancel or expired lease',{timeout:20000},async t=>{
  const path=directories(t);
  for(const condition of ['cancel','expire']){
    const d=path(condition);initialize(d,'healthy',{leaseMs:condition==='cancel'?3000:200,maxMs:9000});
    const db=new DatabaseSync(join(d,'target.sqlite'));db.exec('BEGIN IMMEDIATE');
    const p=spawn(process.execPath,[cli,'resume',d],{stdio:['ignore','ignore','pipe']});
    try{
      for(let i=0;i<150&&statusAdaptive(d).attempts.used===0;i++)await sleep(10);
      assert.equal(statusAdaptive(d).attempts.used,1);assert.equal(db.prepare('SELECT count(*) n FROM attempts').get().n,0);
      if(condition==='cancel')assert.equal(invoke('cancel',d).phase,'cancelled');else await waitForLeaseExpired(d);
      const exit=once(p,'exit');db.exec('COMMIT');await exit;
      assert.deepEqual(physical(d),{attempts:0,records:0,terminal:0});
    }finally{db.close();if(p.exitCode===null&&p.signalCode===null)p.kill('SIGKILL');}
  }
});
test('run and resume agree when an approval wait hits its absolute deadline',{timeout:10000},t=>{
  const d=directories(t)('expired-pending');initialize(d,'withheld',{maxMs:1500});
  const deadline=Date.parse(statusAdaptive(d).deadline);
  assert.equal(invokeAt(deadline-1400,'run',d).phase,'approval-required');
  assert.equal(invokeAt(deadline,'run',d).phase,'exhausted');
  assert.equal(invokeAt(deadline+10,'resume',d).phase,'exhausted');
  assert.equal(physical(d).records,1);
});
