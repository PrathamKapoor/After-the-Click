// Private operator-side reference adapter. Never execute a target supplied in a
// plan, accept arbitrary SQL/URLs, or offer this filesystem interface on a server.
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,existsSync,mkdirSync,realpathSync,lstatSync} from 'node:fs';
import {resolve,dirname,join,relative,isAbsolute,sep} from 'node:path';
import {evaluateObligation} from '../src/platform/obligations.ts';

const hash=x=>createHash('sha256').update(x).digest('hex');
function revision(){
  // Source checkouts carry TypeScript; the local pack carries only compiled JS.
  // Do not guess between competing implementations if both are present.
  const files=['ts','js'].map(extension=>new URL('../src/platform/obligations.'+extension,import.meta.url)).filter(url=>existsSync(url));
  if(files.length!==1)throw Error('Cannot establish exact evaluator implementation in this installation');
  return hash(Buffer.concat([readFileSync(new URL(import.meta.url)),readFileSync(files[0])]));
}
const operation='synthetic submit and retry', effect='local:submission-records';
const predicate=JSON.stringify({effect,expectation:'count_at_most_one'});
const modes=new Set(['healthy','duplicate','withheld','conflict','delayed']);
const finalPhases=new Set(['complete','cancelled','exhausted']);
const check=(ok,message)=>{if(!ok)throw Error(message);};
const bounded=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const sha=x=>hash(JSON.stringify(x));
function tx(db,fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
function openFile(dir,name,readOnly=false){
  const path=resolve(dir);check(realpathSync(path)===path&&lstatSync(path).isDirectory(),'Use an ordinary local state directory');
  const file=join(path,name);check(realpathSync(file)===file&&lstatSync(file).isFile()&&lstatSync(file).nlink===1,'Expected a private regular state file');
  const db=new DatabaseSync(file,{readOnly,timeout:2000});db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');return db;
}
const withDb=(dir,name,ro,fn)=>{const db=openFile(dir,name,ro);try{return fn(db);}finally{db.close();}};
const ledger=(dir,fn,ro=false)=>withDb(dir,'plan.sqlite',ro,fn);
const app=(dir,fn,ro=false)=>withDb(dir,'target.sqlite',ro,fn);
function event(db,kind,reason){db.prepare('INSERT INTO decisions(kind,reason,at) VALUES(?,?,?)').run(kind,reason,Date.now());}
function state(db){
  const row=db.prepare('SELECT * FROM state WHERE id=1').get();check(row,'Missing durable plan');
  const p=JSON.parse(row.plan);
  check(sha(p)===row.approval&&p.version===1&&p.adapter==='disposable-submission/v1'&&modes.has(p.mode)&&p.revision===revision()&&p.operation===operation&&p.effect===effect&&p.maxDispatches===1&&bounded(p.maxReads,1,12)&&bounded(p.leaseMs,50,10000)&&bounded(p.maxMs,200,180000)&&row.deadline===p.created+p.maxMs,'Unavailable or changed reviewed plan/revision; new review required');
  check(['ready','dispatched','reconcile','collecting','approval-required','complete','exhausted','cancelled'].includes(row.phase)&&bounded(row.dispatches,0,p.maxDispatches)&&bounded(row.reads,0,p.maxReads)&&Number.isSafeInteger(row.epoch)&&row.epoch>=0,'Malformed durable checkpoint or budget; refusing further work');
  return {...row,p};
}
export function initAdaptive(dir,mode,{approve=false,maxReads=4,maxMs=30000,leaseMs=750,parent=null}={}){
  check(approve===true&&modes.has(mode)&&bounded(maxReads,1,12)&&bounded(maxMs,200,180000)&&bounded(leaseMs,50,10000),'Explicit local synthetic approval and bounded limits required');
  const path=resolve(dir);check(realpathSync(dirname(path))===dirname(path),'Use an ordinary existing parent');
  // No overwrite, including previously cancelled and partly created runs.
  mkdirSync(path,{mode:0o700});
  const p={version:1,parent,adapter:'disposable-submission/v1',mode,runId:randomUUID(),key:randomUUID(),revision:revision(),operation,effect,maxDispatches:1,maxReads,leaseMs,maxMs,created:Date.now(),sources:mode==='withheld'?[]:mode==='conflict'?['primary','mirror']:['primary']};
  const target=new DatabaseSync(join(path,'target.sqlite'));
  try{target.exec(`CREATE TABLE attempts(id INTEGER PRIMARY KEY,run TEXT,key TEXT,revision TEXT);
    CREATE TABLE records(id TEXT PRIMARY KEY,run TEXT,key TEXT,revision TEXT);
    CREATE TABLE mirror(id TEXT PRIMARY KEY,run TEXT,key TEXT,revision TEXT);
    CREATE TABLE terminal(run TEXT PRIMARY KEY,key TEXT,revision TEXT);
    CREATE TABLE waiting(id INTEGER PRIMARY KEY,run TEXT,key TEXT,revision TEXT)`);}finally{target.close();}
  const db=new DatabaseSync(join(path,'plan.sqlite'));
  try{db.exec(`CREATE TABLE state(id INTEGER PRIMARY KEY CHECK(id=1),plan TEXT NOT NULL,approval TEXT NOT NULL,phase TEXT NOT NULL,deadline INTEGER NOT NULL,dispatches INTEGER NOT NULL DEFAULT 0,reads INTEGER NOT NULL DEFAULT 0,epoch INTEGER NOT NULL DEFAULT 0,lease TEXT,until_ms INTEGER,next_ms INTEGER NOT NULL DEFAULT 0,recorded TEXT,anchor TEXT,extra TEXT);
    CREATE TABLE decisions(seq INTEGER PRIMARY KEY,kind TEXT NOT NULL,reason TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE TABLE observations(id TEXT PRIMARY KEY,payload TEXT NOT NULL,digest TEXT NOT NULL,withdrawn INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE approvals(seq INTEGER PRIMARY KEY,record TEXT NOT NULL,digest TEXT NOT NULL)`);
    tx(db,()=>{db.prepare("INSERT INTO state(id,plan,approval,phase,deadline) VALUES(1,?,?,'ready',?)").run(JSON.stringify(p),sha(p),p.created+p.maxMs);
      if(parent)event(db,'fresh-scope','A new separate budget and isolated correlation were explicitly approved. The earlier investigation and its findings are untouched.');
      event(db,'approved','One isolated synthetic retry pair is authorized; stored deadline, read budget and source permissions will not reset.');});
  }finally{db.close();}
  return statusAdaptive(path);
}
export function rerunAdaptive(previous,next,approved){
  check(approved===true,'Explicit approval for a new budget and new isolated scope required');
  const before=resolve(previous),after=resolve(next),rel=relative(before,after);
  check(rel&&(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)),'Use a separate fresh directory outside the existing run');
  const source=ledger(before,db=>{const r=state(db);check(finalPhases.has(r.phase)||r.phase==='approval-required','Original run is active; no overlapping retry is authorized');
    return {p:r.p,parent:{runId:r.p.runId,approval:r.approval,recorded:r.recorded,phase:r.phase,recordedAnchorDigest:r.anchor?hash(r.anchor):null}};
  },true);
  return initAdaptive(after,source.p.mode,{approve:true,maxReads:source.p.maxReads,maxMs:source.p.maxMs,leaseMs:source.p.leaseMs,parent:source.parent});
}
function reviewSources(db,r){
  if(!r.extra)return r.p.sources;
  const record=db.prepare('SELECT record,digest FROM approvals WHERE digest=?').get(r.extra);
  check(record&&hash(record.record)===r.extra,'Missing or altered additional source approval');
  const v=JSON.parse(record.record);
  check(r.p.mode==='withheld'&&v.source==='primary'&&v.approval===r.approval&&v.run===r.p.runId&&v.key===r.p.key,'Source not approved for this run');
  return ['primary'];
}
export function approveSource(dir,source,approved){
  check(approved===true&&source==='primary','Explicit local approval of primary source required');
  ledger(dir,db=>tx(db,()=>{const r=state(db);check(r.phase==='approval-required'&&r.p.mode==='withheld'&&Date.now()<r.deadline,'Plan is not awaiting this source approval');
    const v=JSON.stringify({source,approval:r.approval,run:r.p.runId,key:r.p.key,approvedAt:Date.now()});
    db.prepare('INSERT INTO approvals(record,digest) VALUES(?,?)').run(v,hash(v));
    db.prepare("UPDATE state SET extra=?,phase='reconcile',next_ms=0 WHERE id=1").run(hash(v));
    event(db,'approve-read','A separately approved read-only source may inspect the same original run. No target retry.');}));
  return statusAdaptive(dir);
}
function evidence(p,source,rows,at){
  const payload={collectorProtocol:'sqlite-readback-v1',table:source==='primary'?'records':'mirror',collectorId:source,
    operation:p.operation,correlationKey:p.key,rows:rows.map(x=>({id:x.id}))};
  return {id:p.runId+':'+source,collector:'sqlite',authority:'primary-record',completeness:'full',scope:p.runId,runId:p.runId,sourceRevisionDigest:p.revision,effectId:p.effect,
    payloadDigest:sha(payload),recordedAt:new Date(at).toISOString(),withdrawn:false,payload};
}
function evaluation(p,receipts){return evaluateObligation(predicate,receipts,{correlationScope:p.runId,correlationKey:p.key,operation:p.operation,effectId:p.effect,expectedRevisionDigest:p.revision,actualRevisionDigest:p.revision,obligationKind:'duplicate_resource'});}
function checkedReceipts(db,r){
  if(r.phase!=='complete'||!r.anchor)return null;
  try{
    const anchor=JSON.parse(r.anchor);const sources=reviewSources(db,r);
    if(anchor.approval!==r.approval||anchor.run!==r.p.runId||anchor.sourceApproval!==r.extra||anchor.ids.length!==sources.length||!sources.length)return null;
    const values=anchor.ids.map(([id,digest],i)=>{
      const row=db.prepare('SELECT * FROM observations WHERE id=?').get(id);check(row&&!row.withdrawn&&hash(row.payload)===digest&&row.digest===digest&&id===r.p.runId+':'+sources[i],'Changed or withdrawn receipt');
      const v=JSON.parse(row.payload);check(v.id===id&&v.runId===r.p.runId&&v.effectId===r.p.effect&&v.sourceRevisionDigest===r.p.revision&&v.payload.collectorId===sources[i]&&v.payload.correlationKey===r.p.key&&v.payload.operation===r.p.operation&&v.payloadDigest===sha(v.payload),'Wrong observation scope');return v;
    });
    return evaluation(r.p,values).verdict===r.recorded?values:null;
  }catch{return null;}
}
export function statusAdaptive(dir){return ledger(dir,db=>{
  const r=state(db);const receipts=checkedReceipts(db,r);const last=db.prepare('SELECT kind,reason FROM decisions ORDER BY seq DESC LIMIT 1').get();
  const unverifiable=r.phase==='complete'&&!receipts;
  return {schemaVersion:1,adapter:r.p.adapter,scope:'live-local-isolated-synthetic',runId:r.p.runId,parent:r.p.parent,approvalDigest:r.approval,revision:r.p.revision,phase:r.phase,decision:unverifiable?'revalidate-evidence':last.kind,reasons:unverifiable?['The historical outcome is retained, but a cited observation is missing, withdrawn, outside scope or changed. Current result: unresolved.']:[last.reason],currentVerdict:receipts?r.recorded:'unresolved',recordedVerdict:r.recorded,
    evidenceIds:receipts?.map(v=>v.id)??[],recordedEvidenceVerifiable:!!receipts,deadline:new Date(r.deadline).toISOString(),attempts:{used:r.dispatches,max:r.p.maxDispatches},collectionRounds:{used:r.reads,max:r.p.maxReads},lease:{epoch:r.epoch,expiresAtMs:r.until_ms},nextObservationAtMs:r.next_ms,decisions:db.prepare('SELECT seq,at,kind,reason FROM decisions ORDER BY seq').all()};
},true);}
function stop(db,phase,kind,reason){db.prepare('UPDATE state SET phase=?,lease=NULL,until_ms=NULL,epoch=epoch+1 WHERE id=1').run(phase);event(db,kind,reason);}
export function cancelAdaptive(dir){
  ledger(dir,db=>tx(db,()=>{const r=state(db);if(finalPhases.has(r.phase))return;
    stop(db,'cancelled','cancelled','No further dispatch, evidence publication or read is authorized. Cancellation does not roll back an already committed effect.');}));return statusAdaptive(dir);
}
function claim(dir){return ledger(dir,db=>tx(db,()=>{
  const now=Date.now(),r=state(db);if(finalPhases.has(r.phase))return null;
  if(now>=r.deadline){stop(db,'exhausted','deadline','Absolute deadline expired; no work may resume.');return null;}
  if(r.phase==='approval-required'||r.next_ms>now||(r.lease&&r.until_ms>now))return null;
  const sources=reviewSources(db,r);
  if(r.phase!=='ready'&&!sources.length){stop(db,'approval-required','approval-required','No approved independent collector. An operator may approve a scoped read, not a retry.');return null;}
  const action=r.phase==='ready'?'dispatch':'collect';
  if(action==='dispatch'&&r.dispatches>=1||action==='collect'&&r.reads>=r.p.maxReads){stop(db,'exhausted','budget','Reserved budget exhausted; unanswered questions are unresolved.');return null;}
  const lease=randomUUID(),epoch=r.epoch+1,until=Math.min(now+r.p.leaseMs,r.deadline);
  db.prepare('UPDATE state SET phase=?,lease=?,epoch=?,until_ms=?,dispatches=dispatches+?,reads=reads+? WHERE id=1')
    .run(action==='dispatch'?'dispatched':'collecting',lease,epoch,until,Number(action==='dispatch'),Number(action==='collect'));
  event(db,action==='dispatch'?'dispatch-reserved':'read-reserved',action==='dispatch'?'Durable write intent committed before any target interaction; at most one retry pair.':
    r.phase==='dispatched'?'Previous action may have committed. Reconcile from the reviewed physical source; do not redispatch.':'Acquire an independent snapshot to resolve the remaining uncertainty.');
  return {p:r.p,lease,epoch,action,sources,until,read:r.reads+1,sourceApproval:r.extra};
}));}
function active(db,c){const r=state(db);return r.lease===c.lease&&r.epoch===c.epoch&&r.until_ms>Date.now()&&r.deadline>Date.now()&&!finalPhases.has(r.phase);}
// This simple synthetic application processes each submission in a separate
// transaction. Healthy deduplication is enforced by a real unique record key;
// the mutant creates a new physical ID per delivery. No expected count is fed
// to the independent read-only observer or to the obligation evaluator.
function persistSubmission(db,p,attempt){
  const id=p.mode==='duplicate'?'record-'+attempt:'record-1';
  db.prepare('INSERT INTO records VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING').run(id,p.runId,p.key,p.revision);
  const projected=p.mode==='conflict'?'record-'+attempt:id;
  db.prepare('INSERT INTO mirror VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING').run(projected,p.runId,p.key,p.revision);
}
// Consistent lock order: target writer first, then planner writer. Do not
// keep a planner lock while waiting to enter the application DB. Hold the
// planner fence across the actual target COMMIT, so an acknowledged cancel
// can never precede an in-flight target commit. Lease/deadline are rechecked
// after waiting for both locks and again immediately before COMMIT.
function fencedTargetWrite(dir,eligible,write){
  return app(dir,target=>{
    target.exec('BEGIN IMMEDIATE');let inTransaction=true;
    try{
      return ledger(dir,planner=>tx(planner,()=>{
        if(!eligible(planner))return false;
        write(target);
        if(!eligible(planner))return false;
        target.exec('COMMIT');inTransaction=false;
        return true;
      }));
    }finally{if(inTransaction)target.exec('ROLLBACK');}
  });
}
async function dispatch(dir,c,hooks){
  for(const attempt of [1,2]){
    const committed=fencedTargetWrite(dir,planner=>active(planner,c),db=>{
      const p=c.p;db.prepare('INSERT INTO attempts VALUES(?,?,?,?)').run(attempt,p.runId,p.key,p.revision);
      if(p.mode==='delayed')db.prepare('INSERT INTO waiting VALUES(?,?,?,?)').run(attempt,p.runId,p.key,p.revision);
      else{persistSubmission(db,p,attempt);
        if(attempt===2)db.prepare('INSERT INTO terminal VALUES(?,?,?)').run(p.runId,p.key,p.revision);}
    });
    if(!committed)return;
    await hooks.afterSubmission?.(attempt,c);
  }
}
export function completeDelayed(dir,approved){
  check(approved===true,'Explicit local synthetic worker approval required');
  const original=ledger(dir,db=>state(db),true);
  const eligible=db=>{const r=state(db);return r.approval===original.approval&&r.p.mode==='delayed'&&r.dispatches===1&&!finalPhases.has(r.phase)&&Date.now()<r.deadline;};
  check(fencedTargetWrite(dir,eligible,appDb=>{
    const p=original.p,args=[p.runId,p.key,p.revision];
    const jobs=appDb.prepare('SELECT id FROM waiting WHERE run=? AND key=? AND revision=? ORDER BY id LIMIT 3').all(...args);
    if(jobs.length!==2)return;
    for(const job of jobs)persistSubmission(appDb,p,job.id);
    appDb.prepare('DELETE FROM waiting WHERE run=? AND key=? AND revision=?').run(...args);
    appDb.prepare('INSERT INTO terminal VALUES(?,?,?)').run(...args);
  }),'No authorized pending synthetic worker action');return statusAdaptive(dir);
}
function observe(dir,c){
  return app(dir,db=>{db.exec('BEGIN');try{
    const p=c.p,values=[p.runId,p.key,p.revision];
    const tables=['terminal','attempts',...c.sources.map(s=>s==='primary'?'records':'mirror')];
    check(tables.every(t=>db.prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name=?").get(t)?.type==='table'),'Ordinary reviewed physical tables required');
    const exact=" WHERE typeof(run)='text' AND run COLLATE BINARY=? AND typeof(key)='text' AND key COLLATE BINARY=? AND typeof(revision)='text' AND revision COLLATE BINARY=?";
    const boundary=db.prepare('SELECT 1 FROM terminal'+exact+' LIMIT 2').all(...values);
    const attempts=db.prepare('SELECT id FROM attempts'+exact+' ORDER BY id LIMIT 3').all(...values);
    if(boundary.length!==1||JSON.stringify(attempts.map(v=>v.id))!=='[1,2]')return {missing:true};
    const receipts=c.sources.map(s=>{const table=s==='primary'?'records':'mirror';
      const rows=db.prepare('SELECT id FROM '+table+exact+' ORDER BY id LIMIT 129').all(...values);
      check(rows.length<=128&&rows.every(v=>typeof v.id==='string'&&v.id.length>0)&&new Set(rows.map(v=>v.id)).size===rows.length,'Invalid or oversized observation');
      return evidence(p,s,rows,Date.now());});
    return {receipts};
  }finally{db.exec('ROLLBACK');}},true);
}
export async function advanceAdaptive(dir,hooks={}){
  const c=claim(dir);if(!c)return statusAdaptive(dir);
  await hooks.afterIntent?.(c);
  if(c.action==='dispatch'){
    await dispatch(dir,c,hooks);await hooks.afterEffect?.(c);
    ledger(dir,db=>tx(db,()=>{if(!active(db,c))return;db.prepare("UPDATE state SET phase='reconcile',lease=NULL,until_ms=NULL WHERE id=1").run();
      event(db,'reconcile','Dispatch returned. Its acknowledgement is not a finding; use an independent read-only observation.');}));
  }else{
    let observation;try{observation=observe(dir,c);}catch{observation={missing:true};}
    await hooks.afterCollection?.(c);
    ledger(dir,db=>tx(db,()=>{if(!active(db,c))return;
      if(observation.missing){
        if(c.read>=c.p.maxReads)stop(db,'exhausted','budget','No verifiable terminal boundary before the read budget expired. No redispatch.');
        else{db.prepare("UPDATE state SET phase='reconcile',lease=NULL,until_ms=NULL,next_ms=? WHERE id=1").run(Date.now()+50);
          event(db,'bounded-wait','Terminal boundary or source unavailable. Wait briefly, then only re-read the original correlation.');}
        return;
      }
      const results=observation.receipts;const verdict=evaluation(c.p,results);
      const ids=results.map(v=>{const payload=JSON.stringify(v),d=hash(payload);db.prepare('INSERT INTO observations(id,payload,digest) VALUES(?,?,?)').run(v.id,payload,d);return [v.id,d];});
      const anchor=JSON.stringify({approval:sha(c.p),run:c.p.runId,sourceApproval:c.sourceApproval,ids});
      db.prepare("UPDATE state SET phase='complete',lease=NULL,until_ms=NULL,recorded=?,anchor=? WHERE id=1").run(verdict.verdict,anchor);
      event(db,'evaluated',verdict.reason);
    }));
    await hooks.afterVerdict?.(c);
  }
  return statusAdaptive(dir);
}
