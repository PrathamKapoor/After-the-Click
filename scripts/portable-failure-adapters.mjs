// Reviewed, finite, synthetic target catalogue. No arbitrary command/host/path input.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {evaluateObligation} from '../src/platform/obligations.ts';
const sha=x=>createHash('sha256').update(x).digest('hex');
const specs={
 reservation:{fixture:'independent-reservation-express',files:['server.mjs','package-lock.json'],db:'reservations.sqlite',table:'reservations',path:'/reservations',operation:'reserve',effect:'reservation',status:200},
 documents:{fixture:'independent-async-documents',files:['server.mjs','worker.mjs','package-lock.json'],db:'documents.sqlite',table:'job_queue',path:'/documents/submit',operation:'submit document',effect:'processing job',status:202}
};
export const schedules=['lost-response','repeated-submission','concurrent-submission','stale-cache','downstream-timeout','cancel-pending-response','reordered-retries'];
export const variants=['healthy','seeded-defect','insufficient'];
const pathFor=(s,x)=>fileURLToPath(new URL('../fixtures/'+s.fixture+'/'+x,import.meta.url));
const revision=s=>sha(JSON.stringify(s.files.map(f=>[f,sha(readFileSync(pathFor(s,f)))])));
export function makePortableApproval(app,schedule,variant,seed=1){
 if(!Object.hasOwn(specs,app)||!schedules.includes(schedule)||!variants.includes(variant)||!Number.isSafeInteger(seed)||seed<0||seed>0x7fffffff)throw Error('Unsupported portable experiment');
 const s=specs[app];return {version:1,app,schedule,variant,seed,targetRevision:revision(s),fixedLocalSynthetic:true,requestLimit:2,readBudget:6,wallMs:10000};
}
export const approvalDigest=c=>sha(JSON.stringify(c));
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const closed=async server=>{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function runPortableExperiment(cap,approved){
 if(approvalDigest(cap)!==approved||JSON.stringify(cap)!==JSON.stringify(makePortableApproval(cap.app,cap.schedule,cap.variant,cap.seed)))throw Error('Exact capability approval required');
 const {app,schedule,variant,seed}=cap,s=specs[app],work=mkdtempSync(join(tmpdir(),'atc-portable-'));
 const runId=randomUUID(), key=sha(runId+':'+seed).slice(0,30),owner='synthetic-'+key;
 const input={request_id:key,...(app==='documents'?{owner,payload:'Synthetic campus document'}:{})};
 const body=JSON.stringify(input),reads=[],boundary=[],attempts=[],arrival=[],dispatched=[];
 let target,server,exited,sqlReads=0,logicalRequests=0,targetLaunched=false,tornDown=false;
 const initialArrived=gate(),retryArrived=gate(),firstCommitted=gate(),releaseResponse=gate(),firstForwarded=gate(),relayFaults=[];
 const start=performance.now(), wall=AbortSignal.timeout(cap.wallMs);
 function timed(p){return new Promise((res,rej)=>{if(wall.aborted){rej(wall.reason);return;}const fail=()=>rej(wall.reason);wall.addEventListener('abort',fail,{once:true});Promise.resolve(p).then(res,rej).finally(()=>wall.removeEventListener('abort',fail));});}
 let receipt;
 try{
  const file=pathFor(s,'server.mjs');assert.equal(revision(s),cap.targetRevision);
  target=spawn(process.execPath,[file,...(variant==='healthy'?[]:['--seeded-duplicate'])],{cwd:work,env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT??''},stdio:['ignore','pipe','pipe']});
  targetLaunched=true;exited=once(target,'exit');exited.catch(()=>{});let stderr='';target.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-300);});
  const lines=createInterface({input:target.stdout});let line;
  try{[line]=await timed(Promise.race([once(lines,'line'),exited.then(()=>{throw Error('Local fixture did not start: '+stderr);})]));}finally{lines.close();}
  const port=JSON.parse(line).port;assert.ok(Number.isInteger(port)&&port>0&&port<65536);
  const origin='http://127.0.0.1:'+port;
  const health=await fetch(origin+'/health',{signal:wall});assert.equal(health.status,200);
  function read(phase,terminal=false){
   if(++sqlReads>cap.readBudget)throw Error('Read budget exhausted');
   const db=new DatabaseSync(join(work,s.db),{readOnly:true});
   try{assert.equal(db.prepare("SELECT type FROM sqlite_schema WHERE name=?").get(s.table).type,'table');
    const rows=(app==='documents'?db.prepare('SELECT id FROM job_queue WHERE request_id=? AND owner=? ORDER BY id').all(key,owner):db.prepare('SELECT id FROM reservations WHERE request_id=? ORDER BY id').all(key)).map(x=>({id:x.id}));
    reads.push({phase,idDigest:sha(JSON.stringify(rows)),rowCount:rows.length});return rows;
   }finally{db.close();}
  }
  const pre=read('precondition');assert.equal(pre.length,0);
  let cacheBody=null;
  server=createServer(async(req,res)=>{try{
   if(req.method==='GET'&&req.url==='/cached-count'&&schedule==='stale-cache'){
    if(cacheBody===null)cacheBody=JSON.stringify({count:pre.length,stage:'before-writes'});res.writeHead(200);res.end(cacheBody);return;
   }
   if(req.method!=='POST'||req.url!=='/effect'){res.writeHead(404);res.end();return;}
   if(++logicalRequests>cap.requestLimit)throw Error('Interaction budget exceeded');
   const label=req.headers['x-synthetic-phase'];assert.ok(['initial','retry'].includes(label));assert.ok(!arrival.includes(label));
   const chunks=[];for await(const b of req)chunks.push(b);assert.equal(Buffer.concat(chunks).toString(),body);
   arrival.push(label);(label==='initial'?initialArrived:retryArrived).resolve();
   if(schedule==='concurrent-submission'){await timed(initialArrived.promise);await timed(retryArrived.promise);}
   if(schedule==='reordered-retries'&&label==='initial')await timed(firstForwarded.promise);
   dispatched.push(label);
   const result=await fetch(origin+s.path,{method:'POST',headers:{'content-type':'application/json'},body,redirect:'error',signal:wall});
   const data=await result.text();assert.equal(result.status,s.status,data.slice(0,80));
   if(schedule==='reordered-retries'&&label==='retry'){assert.equal(read('retry-arrived-before-original').length,1);firstForwarded.resolve();}
   if(label==='initial'&&['lost-response','cancel-pending-response','downstream-timeout'].includes(schedule)){
    assert.equal(read('committed-before-client-response').length,1);firstCommitted.resolve();
    if(schedule==='lost-response'){res.destroy();return;}await timed(releaseResponse.promise);
   }
   if(!res.destroyed){res.writeHead(result.status,{'content-type':'application/json'});res.end(data);}
  }catch(e){relayFaults.push(e.message);res.destroy();}});
  server.listen(0,'127.0.0.1');await timed(once(server,'listening'));
  const relay='http://127.0.0.1:'+server.address().port;
  const post=async(label,signal=wall)=>{const r=await fetch(relay+'/effect',{method:'POST',headers:{'x-synthetic-phase':label},body,signal});await r.text();assert.equal(r.status,s.status);attempts.push({label,status:r.status});};
  if(schedule==='concurrent-submission'){
   await Promise.all([post('initial'),post('retry')]);assert.equal(arrival.length,2);boundary.push('Both requests reached a host barrier before either was forwarded.');
  }else if(schedule==='reordered-retries'){
   const first=post('initial');await timed(initialArrived.promise);await Promise.all([first,post('retry')]);
   assert.deepEqual(arrival,['initial','retry']);assert.deepEqual(dispatched,['retry','initial']);boundary.push('Retry attempt dispatched and committed before the original was released.');
  }else if(schedule==='lost-response'){
   await assert.rejects(post('initial'));await timed(firstCommitted.promise);attempts.push({label:'initial',visible:'connection-closed'});await post('retry');boundary.push('Relay closed connection after independent SQL read found the first effect.');
  }else if(schedule==='cancel-pending-response'||schedule==='downstream-timeout'){
   const controller=new AbortController();const first=post('initial',AbortSignal.any([controller.signal,wall]));
   const rejected=assert.rejects(first,e=>e.name===(schedule==='downstream-timeout'?'TimeoutError':'AbortError'));
   await timed(firstCommitted.promise);
   if(schedule==='downstream-timeout'){const timeout=AbortSignal.timeout(20+seed%13);await once(timeout,'abort');controller.abort(timeout.reason);}
   else controller.abort();
   await rejected;attempts.push({label:'initial',visible:schedule==='downstream-timeout'?'downstream-reply-timeout':'client-cancelled'});
   releaseResponse.resolve();await post('retry');boundary.push(schedule==='downstream-timeout'?'Calling coordinator expired its real deadline while downstream response was held after commit.':'Coordinator cancelled its client wait after commit; a separate approved retry followed. No rollback is inferred.');
  }else if(schedule==='stale-cache'){
   const cached=await(await fetch(relay+'/cached-count',{signal:wall})).text();
   await post('initial');assert.equal(read('primary-has-effect').length,1);
   const after=await(await fetch(relay+'/cached-count',{signal:wall})).text();assert.equal(after,cached);assert.equal(JSON.parse(after).count,0);
   await post('retry');boundary.push('Cache returned the pre-write zero after the independent primary already contained one effect.');
  }else{await post('initial');assert.equal(read('first-acknowledged').length,1);await post('retry');boundary.push('Same bytes, same identity, two acknowledged submissions in order.');}
  assert.equal(logicalRequests,2);assert.deepEqual(relayFaults,[]);
  assert.equal(revision(s),cap.targetRevision);
  const rows=variant==='insufficient'?null:read('terminal',true);
  const sourceRevisionDigest=sha(cap.targetRevision+'|'+(variant==='healthy'?'original':'--seeded-duplicate'));
  const payload={collectorId:'portable_fixture_readonly',correlationKey:key,operation:s.operation,table:s.table,rows:rows??[]};const rawPayload=JSON.stringify(payload);
  const evidence=rows?[{id:randomUUID(),scope:runId,runId,sourceRevisionDigest,collector:'sqlite',authority:'primary-record',completeness:'full',effectId:s.effect,payload,rawPayload,payloadDigest:sha(rawPayload),recordedAt:new Date().toISOString(),withdrawn:false}]:[];
  const verdict=evaluateObligation(JSON.stringify({effect:s.effect,expectation:'count_at_most_one'}),evidence,{effectId:s.effect,operation:s.operation,correlationKey:key,correlationScope:runId,expectedRevisionDigest:sourceRevisionDigest,actualRevisionDigest:sourceRevisionDigest}).verdict;
  receipt={schema:'atc.portable-failure.v1',approval:approved,app,schedule,variant,seed,runId,correlation:key,sourceRevisionDigest,sourceInventory:cap.targetRevision,requestDigest:sha(body),boundary,attempts,arrival,dispatched,sqlReads,reads,evidence,verdict,elapsedMs:Math.round(performance.now()-start)};
 }finally{
  releaseResponse.resolve();firstForwarded.resolve();initialArrived.resolve();retryArrived.resolve();
  await closed(server);
  if(target&&target.exitCode===null&&target.signalCode===null){target.kill('SIGTERM');await Promise.race([exited,pause(1500)]);if(target.exitCode===null&&target.signalCode===null){target.kill('SIGKILL');await exited;}}
  tornDown=!targetLaunched||target.exitCode!==null||target.signalCode!==null;
  // Windows may briefly hold file handles (SQLite, child stdio) after the
  // target process exits; retry the removal so transient EPERM does not fail
  // a valid cleanup, while a genuinely leaked directory still surfaces.
  let removed=false;
  for(let i=0;i<30;i++){
   try{rmSync(work,{recursive:true,force:true});removed=true;break;}
   catch(e){if(!e||(e.code!=='EPERM'&&e.code!=='ENOENT'))throw e;await pause(100);}
  }
  assert.ok(tornDown&&(removed||!existsSync(work)));
 }
 return {...receipt,cleanup:'process exited; synthetic store removed'};
}
