import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
import {projectInvestigationShare} from '../src/platform/investigation.ts';

const origin='http://127.0.0.1:4174';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const targetTemplate=`
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const db=new DatabaseSync(process.argv[2]);
db.exec('CREATE TABLE bookings(id TEXT PRIMARY KEY,correlation_key TEXT NOT NULL)');
const app={post(route, handler){
 const server=createServer(async(req,res)=>{
  if (req.method!=='POST'||req.url!==route) {res.writeHead(404).end();return;}
  await handler(req,res);
 });
 server.listen(0,'127.0.0.1',()=>console.log(server.address().port));
}};
const deduplicate=DEDUPE;
app.post('/bookings',async(req,res)=>{
 let input='';for await(const chunk of req)input+=chunk;
 const key=JSON.parse(input).request_id;
 let row=deduplicate?db.prepare('SELECT id FROM bookings WHERE correlation_key=?').get(key):undefined;
 if(!row){row={id:randomUUID()};db.prepare('INSERT INTO bookings VALUES (?,?)').run(row.id,key);}
 res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(row));
});
`;

test('shareable report discards synthetic canaries in known and future fields',()=>{
 const secret='PRIVATE-CANARY-'+randomUUID();
 const report=projectInvestigationShare({
  id:secret, status:'complete', verdict:'contradicted', currentVerdict:'unresolved',
  verdictStatus:'historical-evidence-unverifiable', conclusion:secret, spent_steps:4,
  plan:{nested:[{raw:secret}]}, adaptiveState:{reasons:[secret]}, integrityProblems:[secret],
  findings:[{title:secret,observed_behavior:secret,severity:secret,verdict:'contradicted',superseded_at:secret}],
  steps:[{kind:'evaluation',state:'done',detail:{body:secret,encoded:Buffer.from(secret).toString('base64')}}],
  receipts:[{id:secret,payload_digest:secret,scope:secret,authority:'primary-record',completeness:'full',withdrawal_reason:secret}],
  extra:{headers:{authorization:secret}}
 });
 assert.ok(!JSON.stringify(report).includes(secret));
 assert.ok(!JSON.stringify(report).includes(Buffer.from(secret).toString('base64')));
 assert.equal(report.machine.investigation.integrityIssueCount,1);
 assert.match(report.human,/Recorded verdict: contradicted/);
 assert.match(report.human,/Observation 1 · primary-record · full/);
});

test('repair verification records real still-broken and repaired revisions and survives restart', {timeout:120000}, async()=>{
 const dir=mkdtempSync(join(tmpdir(),'atc661-repair-'));
 const file=join(dir,'workspace.sqlite');
 const authSecret=randomUUID();
 const children=[];
 let bridge,setup;
 const open=async()=>{
  const auth=createAuthSetup({environment:{databaseUrl:'sqlite-memory://repair-test',googleClientId:'local',
    googleClientSecret:randomUUID(),authSecret,allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:origin},databaseConfig:{sqliteFile:file}});
  assert.equal(auth.available,true);await initializeAuthStorage(auth);return auth;
 };
 const signup=async name=>{
  const reply=await setup.auth.handler(new Request(origin+'/api/auth/sign-up/email',{method:'POST',
    headers:{'content-type':'application/json',origin},body:JSON.stringify({name,email:randomUUID()+'@example.invalid',password:randomUUID()})}));
  assert.equal(reply.status,200);
  return reply.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
 };
 let cookie;
 const request=(path,body,identity=cookie)=>handleWorkspaceRequest(setup,new Request(origin+'/api/workspace/'+path,{
  method:body===undefined?'GET':'POST',headers:{origin,cookie:identity,'content-type':'application/json'},
  body:body===undefined?undefined:JSON.stringify(body)
 }));
 const api=async(path,body)=>{
  const response=await request(path,body);
  const value=await response.json();
  assert.ok(response.ok, path.split('/').at(-1)+' responded '+response.status+': '+JSON.stringify(value));
  return value;
 };
 const startChild=(args,options={})=>{
  const child=spawn(process.execPath,args,{windowsHide:true,...options});
  children.push(child);return child;
 };
 try{
  setup=await open();cookie=await signup('Repair test');const foreign=await signup('Other tenant');
  const workspace=(await api('overview')).workspaces[0].id;
  const project=(await api('workspaces/'+workspace+'/projects',{name:'Local booking fixture'})).id;
  const path='projects/'+project;
  const runner=(await api(path+'/runners',{capabilities:['node']})).token;
  bridge=createServer(async(req,res)=>{
   const chunks=[];for await(const part of req)chunks.push(part);
   const reply=await handleRunnerRequest(setup,new Request(origin+req.url,{
     method:req.method,headers:{authorization:req.headers.authorization??'','content-type':'application/json'},
     body:req.method==='GET'?undefined:Buffer.concat(chunks).toString('utf8')
   }));
   res.writeHead(reply.status,{'content-type':'application/json'}).end(await reply.text());
  });
  bridge.listen(0,'127.0.0.1');await once(bridge,'listening');
  startChild(['scripts/atc-runner.mjs'],{stdio:'ignore',env:{...process.env,ATC_CONTROL_PLANE:'http://127.0.0.1:'+bridge.address().port,ATC_RUNNER_TOKEN:runner,ATC_RUNNER_POLL_MS:'100'}});
  const prepare=async(label,safe)=>{
   const code=targetTemplate.replace('DEDUPE',String(safe))+'// Distinct revision '+label+'\n';
   const script=join(dir,'target-'+label+'.mjs');writeFileSync(script,code);
   const storage=join(dir,'target-'+label+'.sqlite');
   const service=startChild([script,storage],{stdio:['ignore','pipe','ignore']});
   const lines=createInterface({input:service.stdout});
   const [port]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(8000)}),once(service,'exit').then(()=>{throw Error('fixture exited')})]);
   lines.close();
   const snapshot=await api(path+'/source',{origin:'upload',files:[{path:'target.mjs',content:code}]});
   await api(path+'/obligations',{snapshotId:snapshot.snapshotId});
   const row=(await api(path+'/obligations')).obligations.find(o=>o.revision_digest===snapshot.digest&&o.kind==='at_most_once');
   assert.ok(row,'source discovers the booking operation');
   await api(path+'/obligations/'+row.id,{decision:'approved'});
   await api(path+'/bindings',{revisionDigest:snapshot.digest,repositoryRef:'local/reviewed-booking-fixture',runnerSelection:'local',
    startupManifest:JSON.stringify(['node','fixtures/retry-probe-target.mjs']),
    readinessCheck:'process-exit-after-evidence',authorizedEndpoints:JSON.stringify(['POST /bookings']),
    collectorConfig:JSON.stringify({version:1,scriptSha256:sha(readFileSync(resolve('fixtures/retry-probe-target.mjs'))),
      sqlite:{file:storage,table:'bookings',idColumn:'id',correlationColumn:'correlation_key',fresh:true},
      http:{baseUrl:'http://127.0.0.1:'+port,endpoint:'/bookings',correlationField:'request_id',outcomeIdField:'id',
        body:{},timeoutMs:3000,scenario:'response-loss',faultAdapter:'runner-withhold-after-commit-v1'}}),
    cleanupProcedure:'dispose the local test project and database',runtimeBudgetMs:30000,consent:true});
   return {snapshot,row,storage};
  };
  const complete=async step=>{
   for(let i=0;i<70;i++){
    const status=await step();
    if(!['running','awaiting_runner','planning'].includes(status.status))return status;
    await delay(200);
   }
   assert.fail('Runner did not reach a terminal state');
  };
  const execute=async (revision,verdict)=>{
   const id=(await api(path+'/investigation-runs',{obligationId:revision.row.id,budgetCents:200})).id;
   const url=path+'/investigation-runs/'+id;
   assert.equal((await complete(()=>api(url+'/advance',{}))).verdict,verdict);
   return url;
  };
  const healthy=await prepare('A',true);
  await execute(healthy,'supported');
  const original=await prepare('B',false);
  const base=await execute(original,'contradicted');
  const comparison=await api(path+'/comparison',{referenceSnapshotId:healthy.snapshot.snapshotId,candidateSnapshotId:original.snapshot.snapshotId});
  assert.equal(comparison.summary.newly_contradicted,1);
  assert.equal((await api(base)).observerAttempts.length,2);
  const verify=base+'/verify-fix';
  assert.equal((await request(verify,undefined,foreign)).status,404);
  assert.equal((await request(verify+'?preflight=1')).status,409);
  const targets=[];
  const exercises=[...Array.from({length:10},(_,i)=>['D'+(i+1),false,'still-violated']),['C',true,'repaired-in-tested-scope']];
  for(const [label,safe,outcome] of exercises){
   const candidate=await prepare(label,safe);
   const preflight=await api(verify+'?preflight=1');
   assert.equal(preflight.snapshot.id,candidate.snapshot.snapshotId);
   const submission={action:'start',snapshot:preflight.snapshot.id,binding:preflight.binding};
   const bad=await request(verify,{...submission,snapshot:'invented' });assert.equal(bad.status,409);
   const job=await api(verify,submission);
   assert.equal((await api(verify,submission)).candidateRunId,job.candidateRunId);
   const checked=await complete(()=>api(verify,{action:'advance',snapshot:preflight.snapshot.id}));
   assert.equal(checked.status,outcome);
   assert.ok(checked.recorded.candidate.observationIds.length);
   const durable=new DatabaseSync(candidate.storage,{readOnly:true});
   try{assert.equal(durable.prepare('SELECT COUNT(*) AS items FROM bookings').get().items,safe?1:2);}
   finally{durable.close();}
   console.log(JSON.stringify({check:label,status:checked.status,rows:safe?1:2,comparison:checked.recorded}));
   targets.push(checked.recorded);
  }
  await setup.db.destroy();setup=await open();
  const restored=(await api(verify)).verifications.map(item=>item.recorded);
  assert.deepEqual(restored.sort((a,b)=>a.candidateRunId.localeCompare(b.candidateRunId)),targets.sort((a,b)=>a.candidateRunId.localeCompare(b.candidateRunId)));
  const originalDetail=await api(base);
  const observation=originalDetail.receipts.find(item=>item.authority==='primary-record');
  assert.ok(observation);
  await api(path+'/jobs/'+observation.job_id+'/evidence',{evidenceId:observation.id,reason:'Synthetic evidence retired'});
  assert.ok((await api(verify)).verifications.every(attempt=>attempt.status==='stale'&&attempt.recorded!==null));
 }finally{
  for(const child of children)if(child.exitCode===null){const stopped=once(child,'exit');child.kill();await stopped;}
  if(bridge){bridge.closeAllConnections();await new Promise(resolve=>bridge.close(resolve));}
  if(setup)await setup.db.destroy();
  rmSync(dir,{recursive:true,force:true});
 }
});
