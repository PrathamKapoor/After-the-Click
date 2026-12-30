/** Build 45: actual pinned Cooked via reviewed generic platform binding and
 * runner-owned JSON-state readback. Separate conventional direct SQL oracle.
 */
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
import {openCooked} from './cooked-generic-fixture.mjs';
import {runStimulus} from './cooked-validation-attempts.mjs';
import {request} from '@playwright/test';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {once} from 'node:events';
const [prepared,output,selection='all']=process.argv.slice(2);
const allScenarios=['baseline','dedupe-mutant','withheld-readback','native-prewrite','response-loss','response-loss-mutant','cancel-native'];
const scenarios=selection==='all'?allScenarios:selection.split(',');
if(scenarios.some(s=>!allScenarios.includes(s)&&s!=='cancel-reconcile'))throw Error('Unknown scenario');
if(!prepared||!output||process.version!=='v24.21.0')throw Error('Run with Node v24.21.0: node scripts/validate-cooked-platform.mjs PREPARED_DIR RESULT_JSON');
const sha=v=>createHash('sha256').update(v).digest('hex');
const origin='http://localhost:4174',start=performance.now(),results=[];
const driver=fileURLToPath(new URL('./cooked-validation-attempts.mjs',import.meta.url));
const scriptSha256=sha(await readFile(driver));
const setup=createAuthSetup({environment:{databaseUrl:'sqlite-memory://cooked-validation',googleClientId:'local-demo-client',googleClientSecret:'local-demo-secret',authSecret:'synthetic-local-demo-secret',allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:origin},databaseConfig:{sqliteFile:':memory:'}});
await initializeAuthStorage(setup);
const signup=await setup.auth.handler(new Request(origin+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'cooked-'+Date.now()+'@local.demo',password:'SyntheticPass123!',name:'Local Cooked validation'})}));
if(!signup.ok)throw Error('Synthetic auth failed');
const cookies=signup.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
async function api(p,m='GET',body){const r=await handleWorkspaceRequest(setup,new Request(origin+p,{method:m,headers:{'content-type':'application/json',cookie:cookies},body:body===undefined?undefined:JSON.stringify(body)}));const j=await r.json();if(!r.ok)throw Error(m+' '+p+' '+r.status+' '+JSON.stringify(j));return j;}
const ws=(await api('/api/workspace/overview')).workspaces[0].id;
const server=createServer(async(req,res)=>{
 try{const parts=[];for await(const c of req)parts.push(c);const r=await handleRunnerRequest(setup,new Request(origin+new URL(req.url,'http://127.0.0.1').pathname,{method:req.method,headers:{'content-type':'application/json',authorization:req.headers.authorization??''},body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(parts).toString('utf8')}));res.writeHead(r.status,{'content-type':'application/json'});res.end(await r.text());}
 catch{res.writeHead(500);res.end('runner control error');}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const control='http://127.0.0.1:'+server.address().port;
try{
 for(const scenario of scenarios){
  const mode=['native-prewrite','cancel-native','cancel-reconcile'].includes(scenario)?'native-prewrite':scenario.startsWith('response-loss')?'response-loss':'repeat';
  let fixture,child;
  try{
   fixture=await openCooked(prepared,{mutant:scenario.endsWith('-mutant')});
   const conventionalDevice=randomUUID();
   const baselineStart=performance.now(),ctx=await request.newContext();
   let telemetry;
   try{telemetry=await runStimulus(fixture.baseUrl,conventionalDevice,async(u,o)=>{
    const r=await ctx.fetch(u,{method:o.method,headers:o.headers,data:o.body,timeout:20000});
    return {status:r.status(),json:()=>r.json()};
   },{mode,dbPath:fixture.dbPath,observe:fixture.inspect});}finally{await ctx.dispose();}
   const conventional={telemetry,readback:fixture.inspect(conventionalDevice),durationMs:performance.now()-baselineStart};
   const {before,afterFirst,terminal}=telemetry.observations;
   if(mode==='native-prewrite'&&(telemetry.attempts[0].status!==503||telemetry.attempts[1].status!==200||before.payloadDigest!==afterFirst.payloadDigest||before.records.length!==0||afterFirst.records.length!==0||before.requestRecorded||afterFirst.requestRecorded||terminal.records.length!==1))throw Error('Native prewrite boundary not independently established');
   if(mode==='response-loss'&&(telemetry.attempts[0].status!==200||telemetry.attempts[0].callerStatus!==504||afterFirst.records.length!==1||!afterFirst.requestRecorded||telemetry.attempts[1].status!==200))throw Error('Controlled postcommit loss boundary not independently established');
   const onboardingStart=performance.now(),project=await api('/api/workspace/workspaces/'+ws+'/projects','POST',{name:'Cooked '+scenario}),p='/api/workspace/projects/'+project.id;
   const sourceNames=['src/app/api/pickup/route.ts','src/lib/pickup-store.ts','src/lib/pickup.ts','src/lib/db.ts'];
   const files=await Promise.all(sourceNames.map(async path=>({path,content:await readFile(join(fixture.app,path),'utf8')})));
   const snapshot=await api(p+'/source','POST',{origin:'upload',files});
   await api(p+'/obligations','POST',{snapshotId:snapshot.snapshotId});
   const proposed=await api(p+'/obligations'),discovered=await api(p+'/source');
   const write=discovered.candidates.find(c=>c.file===sourceNames[3]&&c.kind==='durable_effect'&&c.method==='INSERT'&&c.path==='state');
   const obligation=proposed.obligations.find(x=>x.kind==='duplicate_resource'&&x.candidate_id===write?.id);
   if(!obligation)throw Error('Actual state INSERT obligation not discovered: '+JSON.stringify(discovered.candidates.filter(c=>c.kind==='durable_effect')));
   await api(p+'/obligations/'+obligation.id,'POST',{decision:'approved'});
   const config=scenario==='withheld-readback'?[]:{version:1,scriptSha256,sqlite:{file:fixture.dbPath,table:'state',idColumn:'id',correlationColumn:'owner',jsonState:{key:'pickup:v1',keyColumn:'key',payloadColumn:'payload',array:'orders',hashedCorrelation:true}}};
   await api(p+'/bindings','POST',{revisionDigest:snapshot.digest,repositoryRef:'PrathamKapoor/Cooked@9016008fe72f8beda0ceb06d33056025e92b8fb4'+(scenario.endsWith('-mutant')?' + local store mutant':''),runnerSelection:'local',startupManifest:JSON.stringify([process.execPath,driver,'--base-url',fixture.baseUrl,'--mode',mode,'--db-path',fixture.dbPath]),readinessCheck:'isolated actual Next GET /api/pickup 200',authorizedEndpoints:JSON.stringify(['GET /api/pickup','POST /api/pickup']),collectorConfig:JSON.stringify(config),runtimeBudgetMs:90000,consent:true});
   const onboardingMs=performance.now()-onboardingStart;
   const run=await api(p+'/investigation-runs','POST',{obligationId:obligation.id,budgetCents:200});
   const queued=await api(p+'/investigation-runs/'+run.id+'/advance','POST');
   const reg=await api(p+'/runners','POST',{capabilities:['node','exec-manifest','evidence-v1']});
   const begin=performance.now();
   child=spawn(process.execPath,['scripts/atc-runner.mjs'],{env:{...process.env,ATC_CONTROL_PLANE:control,ATC_RUNNER_TOKEN:reg.token,ATC_RUNNER_POLL_MS:'100'},stdio:['ignore','ignore','pipe']});
   let runnerError='';child.stderr.on('data',d=>{runnerError=(runnerError+d).slice(-4000)});
   let cancellation;
   if(['cancel-native','cancel-reconcile'].includes(scenario)){
     let active;
     for(let i=0;i<50;i++){await new Promise(r=>setTimeout(r,100));active=await api(p+'/jobs/'+queued.jobId);if(['leased','running'].includes(active.status))break;}
     if(!['leased','running'].includes(active?.status))throw Error('Job not actively leased before cancellation');
     await new Promise(r=>setTimeout(r,350));
     const cancelled=await api(p+'/investigation-runs/'+run.id,'DELETE');
     // Give the runner time to finish or observe cancellation; the cancel
     // marker is not a database rollback and external target writes may occur.
     await new Promise(r=>setTimeout(r,6500));
     const finalJob=await api(p+'/jobs/'+queued.jobId);
     const evidence=await api(p+'/jobs/'+queued.jobId+'/evidence');
     cancellation={before:active.status,investigation:cancelled.status,job:finalJob.status,evidenceCount:evidence.evidence.length};
     if(cancelled.status!=='cancelled'||finalJob.status!=='cancelled'||evidence.evidence.length!==0)throw Error('Cancelled generic run exposed completion or evidence');
     if(scenario==='cancel-reconcile'){
       const ownerPath=p+'/investigation-runs/'+run.id;
       const initial=await api(ownerPath+'/cancellation-receipt');
       if(initial.rollbackGuaranteed!==false||initial.availableCollectors.length!==1)throw Error('Expected a cancelled run with one original persistent collector');
       const approved=await api(ownerPath+'/reconciliation','POST',{consent:true,collectorId:initial.availableCollectors[0].collectorId});
       const reconciliationStart=performance.now();
       const operator=spawn(process.execPath,['scripts/reconcile-cancelled.mjs',approved.id],{env:{...process.env,ATC_CONTROL_PLANE:control,ATC_RUNNER_TOKEN:reg.token,ATC_ALLOWED_RECONCILIATION_SQLITE_PATHS:JSON.stringify([fixture.dbPath])},stdio:['ignore','pipe','pipe']});
       let out='',err='';operator.stdout.on('data',d=>out+=d);operator.stderr.on('data',d=>err+=d);const [code]=await once(operator,'close');
       if(code!==0)throw Error('Approved read-only reconciliation failed: '+err.slice(0,300));
       const after=await api(ownerPath+'/cancellation-receipt');
       const observed=after.reconciliations.find(x=>x.id===approved.id);
       if(!observed||observed.status!=='observed'||after.rollbackGuaranteed!==false||after.executionStopped!=='unknown')throw Error('Incorrect reconciliation receipt');
       const independent=fixture.inspect(observed.receipt.correlationKey).records.map(r=>r.id).sort();
       if(JSON.stringify(independent)!==JSON.stringify([...observed.receipt.recordIds].sort()))throw Error('Post-cancel observation differs from independent SQL');
       const original=await api(ownerPath),originalEvidence=await api(p+'/jobs/'+queued.jobId+'/evidence');
       if(original.status!=='cancelled'||originalEvidence.evidence.length!==0)throw Error('Reconciliation modified original cancellation');
       cancellation.reconciliation={initial,approved: {id:approved.id,status:approved.status},result:JSON.parse(out),after,durationMs:performance.now()-reconciliationStart,independentRecordIds:independent};
     }
   }
   let detail;
   for(let i=0;i<300;i++){await new Promise(r=>setTimeout(r,200));await api(p+'/investigation-runs/'+run.id+'/advance','POST').catch(()=>null);detail=await api(p+'/investigation-runs/'+run.id);if(['complete','failed','cancelled'].includes(detail.status))break;}
   const report=await api(p+'/investigation-runs/'+run.id+'/report');
   const state=fixture.state();
   const owners=[...new Set(state.orders.map(o=>o.owner))].filter(owner=>owner!==conventional.readback.owner);
   const independentCounts=owners.map(owner=>({owner,records:state.orders.filter(o=>o.owner===owner).map(o=>({id:o.id,status:o.status})),held:state.orders.filter(o=>o.owner===owner&&!['Collected','Cancelled','Expired'].includes(o.status)).length}));
   results.push({scenario,setupMs:fixture.setupMs,sourceInventory:fixture.sourceInventory,dependencyInventory:fixture.deps,storeSha256:fixture.storeSha256,sourceFiles:Object.fromEntries(files.map(f=>[f.path,sha(f.content)])),snapshotDigest:snapshot.digest,obligation:{kind:obligation.kind,title:obligation.title,operation:obligation.operation},conventional,onboardingMs,investigationMs:performance.now()-begin,status:detail.status,verdict:detail.verdict,conclusion:detail.conclusion,runnerError,independentCounts,cancellation,evidenceReport:report.machine});
  }catch(e){results.push({scenario,status:'harness-error',error:String(e),targetLogs:fixture?.logs()});}
  finally{if(child&&child.exitCode===null){const e=once(child,'exit');child.kill('SIGTERM');await e;}if(fixture)try{await fixture.cleanup();}catch(e){results.at(-1).cleanupError=String(e);}}
  console.log(scenario,results.at(-1).status,results.at(-1).verdict??results.at(-1).error);
  await writeFile(output,JSON.stringify({sourceRevision:'9016008fe72f8beda0ceb06d33056025e92b8fb4',node:process.version,scriptSha256,elapsedMs:performance.now()-start,results},null,2)+'\n');
 }
}finally{server.close();await setup.db.destroy();}
if(results.some(r=>['cancel-native','cancel-reconcile'].includes(r.scenario)?(r.status!=='cancelled'||r.cancellation?.job!=='cancelled'||r.cleanupError):r.status!=='complete'||r.verdict!==(r.scenario==='withheld-readback'?'unresolved':r.scenario.endsWith('-mutant')?'contradicted':'supported')||r.cleanupError))process.exitCode=1;
