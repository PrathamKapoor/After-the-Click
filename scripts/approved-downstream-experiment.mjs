// Trusted-local application-specific execution adapter. Does not execute generic
// imported commands or infer capabilities from application output.
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
const target=fileURLToPath(new URL('../fixtures/downstream-experiments/target.py',import.meta.url));
const hash=v=>createHash('sha256').update(v).digest('hex');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const modes=['delayed-processing','partial-failure','worker-restart','repeated-webhook','database-rollback'];
export function fixtureScope(scenario){
 if(!modes.includes(scenario))throw Error('Unsupported fixture capability');
 const effectId=scenario==='database-rollback'?'scoped-order':'scoped-delivery';
 return {effectId,operation:scenario==='database-rollback'?'retry transaction':'local downstream effect',revisionDigest:hash(readFileSync(target))};
}
export function reviewedFixtureCapability(scenario,{seeded=false,withheld=false}={}){
 return {schemaVersion:1,adapter:'synthetic-downstream-v1',scenario,scope:fixtureScope(scenario),seeded,withheld,permission:'approved',isolation:'trusted-local-synthetic-only',budget:{wallMs:8000,interactions:5,launches:4,collectorReads:20}};
}
export function approvalDigest(c){return hash(JSON.stringify(c));}
export async function executeDownstreamExperiment(cap,approvedDigest){
 const start=performance.now(),children=new Set(),receipts=[],observations=[];
 const actual={targetInteractions:0,processLaunches:0,collectorReads:0,wallMs:0};
 const denied=reason=>({status:'unavailable',reason,scenario:cap?.scenario??null,boundaryEstablished:false,rows:null,observations,receipts,actual:{...actual,wallMs:performance.now()-start},cleanupComplete:true});
 if(!cap||!modes.includes(cap.scenario)||cap.adapter!=='synthetic-downstream-v1'||cap.permission!=='approved'||cap.isolation!=='trusted-local-synthetic-only'||approvalDigest(cap)!==approvedDigest||JSON.stringify(cap.scope)!==JSON.stringify(fixtureScope(cap.scenario))||
   typeof cap.seeded!=='boolean'||typeof cap.withheld!=='boolean'||!cap.budget||!['wallMs','interactions','launches','collectorReads'].every(k=>Number.isSafeInteger(cap.budget[k])&&cap.budget[k]>0)||cap.budget.wallMs>8000||cap.budget.interactions>10||cap.budget.launches>10||cap.budget.collectorReads>50)
   return denied('Invalid or unapproved exact fixture capability; no target launched.');
 const required={'delayed-processing':[2,2,3],'partial-failure':[3,3,3],'worker-restart':[3,3,5],'repeated-webhook':[2,1,2],'database-rollback':[2,2,5]}[cap.scenario];
 if(cap.budget.interactions<required[0]||cap.budget.launches<required[1]||cap.budget.collectorReads<required[2]||cap.budget.wallMs<1000)
   return denied('Budget cannot accommodate minimum required experiment and readback; no target launched.');
 const work=mkdtempSync(join(tmpdir(),'atc-downstream-')),dbPath=join(work,'target.sqlite'),key=randomUUID();
 const runId='downstream:'+key;
 let terminalEvidence=null;
 let rows=null,boundaryEstablished=false,status='unavailable',reason='Experiment did not complete',cleanupComplete=false;
 const remaining=()=>Math.max(0,cap.budget.wallMs-(performance.now()-start));
 const check=()=>{if(remaining()<=0)throw Error('Wall budget exhausted');};
 function count(kind,limit){check();if(actual[kind]>=cap.budget[limit])throw Error('Approved '+limit+' cap exhausted');actual[kind]++;}
 function launch(action,{interaction=true,seed=false,release}={}){
  if(interaction)count('targetInteractions','interactions');
  count('processLaunches','launches');
  if(hash(readFileSync(target))!==cap.scope.revisionDigest)throw Error('Source digest changed');
  const child=spawn('python3',[target,'--db',dbPath,'--key',key,'--action',action,...(seed?['--seed-duplicate']:[]),...(release?['--release',release]:[])],{cwd:work,env:{PATH:process.env.PATH??'',SYSTEMROOT:process.env.SYSTEMROOT??'',TMPDIR:work},stdio:['ignore','pipe','ignore']});
  const exited=once(child,'exit');exited.catch(()=>{});children.add(child);
  child.once('exit',()=>children.delete(child));
  receipts.push({kind:'host-process-launch',action,pid:child.pid??null});
  return {child,exited,action};
 }
 async function finish(proc,expected=0){
  const timeout=Math.max(1,remaining());let timer;
  try{
   const [code,signal]=await Promise.race([proc.exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Process timeout')),timeout)})]);
   receipts.push({kind:'host-process-exit',action:proc.action,pid:proc.child.pid,code,signal});
   if(expected!==null&&code!==expected)throw Error('Unexpected exit for '+proc.action);
   return {code,signal};
  }finally{clearTimeout(timer);}
 }
 function read(label){
  count('collectorReads','collectorReads');
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
   const ids=table=>db.prepare('SELECT id FROM '+table+' WHERE key=? ORDER BY id').all(key).map(r=>String(r.id));
   const value={kind:'independent-sqlite',label,observedAtMs:performance.now()-start,orders:ids('orders'),jobs:db.prepare('SELECT id,state FROM jobs WHERE key=? ORDER BY id').all(key),deliveries:ids('deliveries'),failedAttempts:ids('failed_attempts')};
   observations.push(value);
   if(['after-worker','after-identical-webhook','after-retry'].includes(label)){
    // Bind the actual independent SQL read to the host run and verified source
    // at collection time, not to caller-supplied evaluator context.
    const sourceRevisionDigest=hash(readFileSync(target));
    if(sourceRevisionDigest!==cap.scope.revisionDigest)throw Error('Source digest changed at collection');
    const ids=label==='after-retry'?value.orders:value.deliveries;
    const payload={correlationKey:key,operation:cap.scope.operation,table:label==='after-retry'?'orders':'deliveries',collectorId:'fixture_readonly_sqlite',rows:ids.map(id=>({id}))};
    const rawPayload=JSON.stringify(payload);
    terminalEvidence={id:randomUUID(),collector:'sqlite',authority:'primary-record',completeness:'full',scope:runId,runId,sourceRevisionDigest,payload,payloadDigest:hash(rawPayload),rawPayload,withdrawn:false,effectId:cap.scope.effectId,recordedAt:new Date().toISOString()};
   }
   return value;
  }finally{db.close();}
 }
 async function readiness(proc,marker){
  const lines=createInterface({input:proc.child.stdout});
  try{
   const [line]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(Math.max(1,Math.floor(remaining())))}),proc.exited.then(()=>{throw Error('Process exited before readiness')})]);
   if(line!==marker)throw Error('Unexpected scheduling marker');
   // Readiness marker schedules the independent read; it is not evidence.
  }finally{lines.close();}
 }
 async function stop(proc){
  if(proc.child.exitCode===null&&proc.child.signalCode===null)proc.child.kill('SIGKILL');
  return finish(proc,null);
 }
 const pending=x=>x.jobs.length===1&&x.jobs[0].state==='pending';
 try{
  const mode=cap.scenario;
  if(mode==='delayed-processing'||mode==='partial-failure'||mode==='worker-restart'){
   await finish(launch('submit'));const before=read('before-worker');
   if(before.orders.length!==1||!pending(before)||before.deliveries.length!==0)throw Error('Expected independent pending boundary missing');
   if(mode==='delayed-processing'){
    await wait(60);const observed=read('after-controlled-delay-before-worker');
    if(!pending(observed)||observed.deliveries.length!==0||observed.observedAtMs-before.observedAtMs<50)throw Error('Delayed boundary not independently established');
   }else if(mode==='partial-failure'){
    await finish(launch('worker-fail'),75);const failed=read('after-failed-worker');
    if(failed.orders.length!==1||!pending(failed)||failed.failedAttempts.length!==1||failed.deliveries.length!==0)throw Error('Partial downstream boundary missing');
   }else{
    const held=launch('worker-hold',{seed:false});
    await readiness(held,'checkpoint-ready');
    const checkpoint=read('checkpoint-before-kill');
    if(!pending(checkpoint)||checkpoint.deliveries.length!==1)throw Error('Independent restart checkpoint not observed');
    const stopped=await stop(held);
    if(stopped.signal!=='SIGKILL')throw Error('Host did not observe killed worker');
    const after=read('checkpoint-after-kill');
    if(!pending(after)||JSON.stringify(after.deliveries)!==JSON.stringify(checkpoint.deliveries))throw Error('Checkpoint did not persist across killed process');
   }
   boundaryEstablished=true;
   await finish(launch('worker',{seed:cap.seeded}));const completed=read('after-worker');
   if(completed.jobs.length!==1||completed.jobs[0].state!=='complete')throw Error('Terminal job state missing');
   rows=completed.deliveries;
  }else if(mode==='repeated-webhook'){
   const server=launch('webhook-server',{interaction:false,seed:cap.seeded});
   const lines=createInterface({input:server.child.stdout});
   try{
    const [line]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(Math.max(1,Math.floor(remaining())))}),server.exited.then(()=>{throw Error('Webhook server exited')})]);
    const port=JSON.parse(line).port;if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid loopback port');
    const body=JSON.stringify({event_id:key});
    const post=async()=>{count('targetInteractions','interactions');const r=await fetch('http://127.0.0.1:'+port+'/webhook',{method:'POST',headers:{'content-type':'application/json'},body,redirect:'manual',signal:AbortSignal.timeout(Math.max(1,Math.floor(remaining())))});await r.arrayBuffer();receipts.push({kind:'runner-http-observation',status:r.status,requestDigest:hash(body)});if(r.status!==200)throw Error('Webhook not acknowledged');};
    await post();const first=read('after-first-webhook');if(first.deliveries.length!==1)throw Error('First webhook did not persist one delivery');
    await post();const second=read('after-identical-webhook');boundaryEstablished=true;rows=second.deliveries;
   }finally{lines.close();await stop(server);}
  }else{
   const release=join(work,'release-rollback');
   const held=launch('rollback-hold',{release});
   // A separately opened write connection observes the held transaction lock,
   // while read-only SQL cannot see uncommitted rows. Then release the rollback.
   await readiness(held,'rollback-ready');
   let locked=false,q;
   count('collectorReads','collectorReads');
   try{q=new DatabaseSync(dbPath);q.exec('PRAGMA busy_timeout=5; BEGIN IMMEDIATE; ROLLBACK;');}
   catch(e){if(/locked|busy/i.test(String(e.message)))locked=true;else throw e;}
   finally{q?.close();}
   if(!locked)throw Error('Independent writer lock not observed');
   receipts.push({kind:'independent-sqlite-writer-lock',observed:true});
   const inTx=read('while-write-transaction-open');
   if(inTx.orders.length!==0)throw Error('Uncommitted row visible to independent reader');
   writeFileSync(release,'approved rollback barrier',{flag:'wx'});
   await finish(held,75);const rolled=read('after-explicit-rollback');
   if(rolled.orders.length!==0)throw Error('Rollback did not preserve zero records');
   boundaryEstablished=true;
   await finish(launch('retry',{seed:cap.seeded}));
   rows=read('after-retry').orders;
  }
  if(cap.withheld){rows=null;reason='Terminal readback deliberately withheld by approved negative control';status='unresolved';}
  else{status='collected';reason='Required independent boundary and terminal scoped readback collected';}
 }catch(error){rows=null;status='unavailable';reason=String(error.message??error);}
 finally{
  for(const child of children){try{child.kill('SIGKILL');if(child.exitCode===null&&child.signalCode===null)await Promise.race([once(child,'exit'),wait(1000)]);}catch{}}
  cleanupComplete=children.size===0;
  try{rmSync(work,{recursive:true,force:true});}catch{cleanupComplete=false;}
 }
 if(!cleanupComplete){rows=null;status='unavailable';reason='Cleanup incomplete';}
 if(cap.withheld&&observations.length){
  // The negative-control assessment must not receive the terminal rows through
  // another channel. Boundary observations are retained; terminal read is withheld.
  const last=observations.at(-1);if(['after-worker','after-identical-webhook','after-retry'].includes(last.label))observations.pop();
 }
 return {status,reason,scenario:cap.scenario,scope:cap.scope,key,runId,boundaryEstablished,rows,evidence:status==='collected'&&boundaryEstablished&&cleanupComplete&&terminalEvidence?[terminalEvidence]:[],observations,receipts,actual:{...actual,wallMs:performance.now()-start},cleanupComplete};
}
