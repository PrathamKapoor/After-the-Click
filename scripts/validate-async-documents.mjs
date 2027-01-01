// Independently authored document+async job target. Actual public platform APIs,
// runner-owned HTTP and SQL; independent Playwright+SQL uses separate identities.
import assert from 'node:assert/strict';
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync,existsSync,writeFileSync,symlinkSync,cpSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {request} from '@playwright/test';
import {once} from 'node:events';

const root=resolve('fixtures/independent-async-documents'),baseSources=['server.mjs','worker.mjs','package.json'].map(path=>({path,content:readFileSync(join(root,path),'utf8')}));
const cases=JSON.parse(readFileSync(join(root,'cases.json'),'utf8'));
const sha=x=>createHash('sha256').update(x).digest('hex'),sleep=ms=>new Promise(r=>setTimeout(r,ms)),origin='http://localhost:4174';
const output=process.argv[2],selection=process.argv[3]??'portfolio';
const impactPath=resolve(process.argv[4]??'src/platform/release-impact.ts');
if(!existsSync(join(root,'node_modules/express/package.json')))throw Error('Install fixture dependencies');
const shape={endpoint:'/documents/submit',table:'job_queue',wording:'Document received. Repeating the same request will not schedule another job.'};
const maintenance=[
 {id:'maintenance-base',mode:'safe',readback:'full',changes:{}},
 {id:'maintenance-schema',mode:'safe',readback:'full',changes:{table:'work_items'}},
 {id:'maintenance-wording',mode:'safe',readback:'full',changes:{wording:'Document accepted. Retrying the same request does not add another processing job.'}},
 {id:'maintenance-route',mode:'safe',readback:'full',changes:{endpoint:'/documents/process'}}
];
const plan=selection==='maintenance'?maintenance:cases;
export async function runAsyncDocumentCase(c, strategy='reviewed', options={}) {
 const referenceFiles=options.referenceFiles??baseSources;
 const begin=performance.now(),dir=mkdtempSync(join(tmpdir(),'atc54-async-')),targetDir=join(dir,'target'),dataDir=join(dir,'data');
 let target,child,control,setup;
 try{
  mkdirSync(targetDir);mkdirSync(dataDir);
  // Symlinked node_modules keeps the target identical to the fixture on POSIX.
  // Windows requires symlink privileges; fall back to a recursive copy so the
  // same pinned dependencies resolve without admin/Developer Mode.
  try{symlinkSync(join(root,'node_modules'),join(targetDir,'node_modules'),'dir');}catch(e){if(e&&(e.code==='EPERM'||e.code==='EACCES')){cpSync(join(root,'node_modules'),join(targetDir,'node_modules'),{recursive:true,dereference:true});}else throw e;}
  const changed={...shape,...c.changes},patchStarted=performance.now();
  const files=options.files??baseSources.map(f=>({path:f.path,content:Object.entries(c.changes??{}).reduce((text,[k,v])=>text.replaceAll(shape[k],v),f.content)}));
  for(const f of files)writeFileSync(join(targetDir,f.path),f.content);
  const targetPatchMs=performance.now()-patchStarted;
  const entry=join(targetDir,'server.mjs');const flag=c.mode==='safe'?[]:['--'+c.mode];
  target=spawn(process.execPath,[entry,...flag],{cwd:dataDir,env:{PATH:'/usr/bin:/bin'},stdio:['ignore','pipe','pipe']});
  let targetLogs='';target.stderr.on('data',x=>targetLogs+=x);
  const ready=await new Promise((r,j)=>{let buf='';const timeout=setTimeout(()=>j(Error('Target readiness timeout '+targetLogs)),20000);target.stdout.on('data',x=>{buf+=x;try{const p=JSON.parse(buf);if(p.ready){clearTimeout(timeout);r(p)}}catch{}});target.once('exit',code=>{clearTimeout(timeout);j(Error('Target exited '+code))});});
  const baseUrl='http://127.0.0.1:'+ready.port,dbPath=join(dataDir,'documents.sqlite');
  const baselineCfg={endpoint:changed.endpoint,table:changed.table,wording:changed.wording,method:'POST',correlationColumn:'request_id',ownerColumn:'owner',owner:'qa-owner',identityField:'submission_id'};
  const performConventional=!options.paired||strategy==='conventional';
  const configStart=performance.now();if(performConventional)writeFileSync(join(dir,'conventional-config.json'),JSON.stringify(baselineCfg));const conventionalConfigurationMs=performance.now()-configStart;
  const key=randomUUID(),owner='qa-owner',body={request_id:key,owner,payload:'synthetic thesis'};
  const contexts=performConventional?await request.newContext({baseURL:baseUrl}):null;
  const post=async b=>{const res=await contexts.post(baselineCfg.endpoint,{data:b});return {status:res.status(),body:await res.json()}};
  const readRows=(k,o,table=baselineCfg.table)=>{const db=new DatabaseSync(dbPath,{readOnly:true});try{return db.prepare('SELECT * FROM "'+table+'" WHERE request_id=? AND owner=? ORDER BY id').all(k,o)}finally{db.close()}};
  const baselineStart=performance.now();
  let visible, baseline;
  if(performConventional){
  try{
   if(c.unrelated){await post({...body,owner:'foreign-owner'});await post({...body,request_id:'unrelated-request'});}
   visible=[await post(body),await post(body)];
  }finally{await contexts.dispose();}
  assert.ok(visible.every(x=>x.status===202&&x.body.message===baselineCfg.wording));
  const until=performance.now()+60000;let rows;
  do{rows=readRows(key,owner);if(rows.length&&rows.every(x=>x.status==='complete'))break;await sleep(25)}while(performance.now()<until);
  assert.ok(rows.length&&rows.every(x=>x.status==='complete'),'Independent worker did not durably complete');
  baseline={durationMs:performance.now()-baselineStart,configurationMs:conventionalConfigurationMs,http:visible,jobRows:rows,unrelatedCount:c.unrelated?readRows(key,'foreign-owner').length+readRows('unrelated-request',owner).length:0,sqlCount:rows.length,httpIdentityEqual:visible[0].body.submission_id===visible[1].body.submission_id,verdict:c.readback==='full'?(rows.length===1?'supported':'contradicted'):'unresolved'};
  }
  if(strategy==='conventional')return {id:c.id,strategy,targetPatchMs,targetChangedFiles:files.filter(f=>f.content!==referenceFiles.find(o=>o.path===f.path)?.content).map(f=>f.path),configuredFields:Object.keys(baselineCfg),changedConfigFields:Object.keys(c.changes??{}),baseline,wallMs:performance.now()-begin};
  const onboardStart=performance.now();
  setup=createAuthSetup({environment:{databaseUrl:'sqlite-memory://async-validation',googleClientId:'local-demo-client',googleClientSecret:'local-demo-secret',authSecret:'synthetic-local-demo-secret',allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:origin},databaseConfig:{sqliteFile:':memory:'}});
  await initializeAuthStorage(setup);
  const sign=await setup.auth.handler(new Request(origin+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:randomUUID()+'@local.test',password:'SyntheticPass123!',name:'Async validation'})}));
  const cookie=sign.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  const api=async(path,m='GET',body)=>{const r=await handleWorkspaceRequest(setup,new Request(origin+path,{method:m,headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)}));const j=await r.json();if(!r.ok)throw Error(m+' '+path+' '+r.status+' '+JSON.stringify(j));return j;};
  const ws=(await api('/api/workspace/overview')).workspaces[0].id;
  const project=await api('/api/workspace/workspaces/'+ws+'/projects','POST',{name:'Independent async '+c.id+' '+strategy}),p='/api/workspace/projects/'+project.id;
  let referenceSnapshot,referenceDiscovery,referenceGuidance,comparison,impactSelection;
  if((selection==='maintenance'&&Object.keys(c.changes??{}).length)||options.compareReference){referenceSnapshot=await api(p+'/source','POST',{files:referenceFiles});referenceDiscovery=await api(p+'/source');referenceGuidance=await api(p+'/guidance');await api(p+'/obligations','POST',{snapshotId:referenceSnapshot.snapshotId});}
  const importStart=performance.now(),snapshot=await api(p+'/source','POST',{files}),proposalMs=performance.now()-importStart;
  const proposed=snapshot.proposal?.fields??{};
  const discovered=await api(p+'/source');await api(p+'/obligations','POST',{snapshotId:snapshot.snapshotId});
  const candidate=discovered.candidates.find(x=>x.file==='server.mjs'&&x.kind==='durable_effect'&&x.method==='INSERT'&&x.path===changed.table);
  const obligation=(await api(p+'/obligations')).obligations.find(x=>x.kind==='duplicate_resource'&&x.candidate_id===candidate?.id);
  if(!obligation)throw Error('Actual queue insertion not discovered');
  await api(p+'/obligations/'+obligation.id,'POST',{decision:'approved'});
  const desired={endpoint:changed.endpoint,table:changed.table,wording:changed.wording,idColumn:'id',correlationColumn:'request_id',databaseFile:'documents.sqlite',correlationField:'request_id',outcomeIdField:'submission_id',method:'POST'};
  const fieldMap={wording:'promise'};
  const assistedAccepted=[],manualFields=[];
  for(const [k,v] of Object.entries(desired)){
   if(strategy==='assisted'&&proposed[fieldMap[k]??k]?.value===v){desired[k]=proposed[fieldMap[k]??k].value;assistedAccepted.push(k);}
   else manualFields.push(k);
  }
  // Human-review boundary: the queue table is deliberately distinguished
  // from visible submissions. A proposal for the wrong table is not accepted.
  const runtimeCfg={file:dbPath,table:desired.table,idColumn:desired.idColumn,correlationColumn:desired.correlationColumn,fixedScope:{column:'owner',value:owner}};
  const collectorConfig={version:1,scriptSha256:sha(files[0].content),...(c.readback==='withheld'?{readbacks:[]}:c.readback==='conflict'?{readbacks:[{id:'primary',kind:'sqlite',...runtimeCfg},{id:'projection',kind:'sqlite',...runtimeCfg,table:'job_projection'}]}:{sqlite:runtimeCfg}),http:{baseUrl,endpoint:desired.endpoint,correlationField:desired.correlationField,responseCorrelationField:'request_id',outcomeIdField:desired.outcomeIdField,body:{owner,payload:body.payload},scenario:'sequential-retry',timeoutMs:2500}};
  const binding={revisionDigest:snapshot.digest,repositoryRef:'local/independent-async-documents',runnerSelection:'local',startupManifest:JSON.stringify([process.execPath,entry,...flag]),readinessCheck:baseUrl+'/health',authorizedEndpoints:JSON.stringify(['POST '+desired.endpoint]),collectorConfig:JSON.stringify(collectorConfig),runtimeBudgetMs:30000,consent:true};
  const configBuildStart=performance.now();writeFileSync(join(dir,'reviewed-binding.json'),JSON.stringify(binding));const bindingConfigurationMs=performance.now()-configBuildStart;
  await api(p+'/bindings','POST',binding);
  let releaseImpact=null;
  if(strategy==='assisted'&&referenceSnapshot){
   const impactStart=performance.now();
   const {analyzeReleaseImpact}=await import(pathToFileURL(impactPath).href);
   const reviewed={id:'reviewed-queue-once',wording:shape.wording,operation:'POST '+shape.endpoint,sourcePaths:['server.mjs','worker.mjs'],reviewedRevision:referenceSnapshot.digest};
   const candidateReview={...reviewed,wording:changed.wording,operation:'POST '+changed.endpoint,reviewedRevision:snapshot.digest};
   const report=analyzeReleaseImpact({base:{revision:referenceSnapshot.digest,files:referenceFiles,complete:true},candidate:{revision:snapshot.digest,files,complete:true},obligations:[reviewed],candidateObligations:[candidateReview],mode:'impact'});
   releaseImpact={elapsedMs:performance.now()-impactStart,analyzerSha256:sha(readFileSync(impactPath)),expectedSelected:['reviewed-queue-once'],report};
   // Fail closed rather than silently skipping required verification.
   assert.ok(report.selection.selectedIds.includes('reviewed-queue-once'),'Impact omitted reviewed changed queue requirement');
  }
  const onboardingMs=performance.now()-onboardStart;
  const run=await api(p+'/investigation-runs','POST',{obligationId:obligation.id,budgetCents:200});
  const reg=await api(p+'/runners','POST',{});
  control=createServer(async(req,res)=>{try{let body='';for await(const c of req)body+=c;const a=await handleRunnerRequest(setup,new Request(origin+req.url,{method:req.method,headers:{'content-type':'application/json',authorization:req.headers.authorization??''},body:body||undefined}));res.writeHead(a.status,{'content-type':'application/json'});res.end(await a.text())}catch{res.writeHead(500);res.end('control error')}});
  await new Promise(r=>control.listen(0,'127.0.0.1',r));
  child=spawn(process.execPath,['scripts/atc-runner.mjs'],{env:{...process.env,ATC_CONTROL_PLANE:'http://127.0.0.1:'+control.address().port,ATC_RUNNER_TOKEN:reg.token,ATC_RUNNER_POLL_MS:'50'},stdio:['ignore','ignore','pipe']});
  let runnerError='';child.stderr.on('data',d=>runnerError+=d);
  const executionStart=performance.now();await api(p+'/investigation-runs/'+run.id+'/advance','POST');
  let detail;for(let i=0;i<600;i++){await sleep(100);await api(p+'/investigation-runs/'+run.id+'/advance','POST');detail=await api(p+'/investigation-runs/'+run.id);if(['complete','failed','cancelled'].includes(detail.status))break;}
  const executionMs=performance.now()-executionStart,report=await api(p+'/investigation-runs/'+run.id+'/report');
  const jobs=await setup.db.selectFrom('execution_jobs').where('project_id','=',project.id).selectAll().execute();
  const receipts=[],actualRows=[];
  for(const job of jobs){
   const ev=(await api(p+'/jobs/'+job.id+'/evidence')).evidence.map(r=>({...r,payload:JSON.parse(r.payload)}));
   const http=ev.find(x=>x.collector==='http');
   if(http){const k=http.payload.correlationKey;let observed;const deadline=performance.now()+30000;do{observed=readRows(k,owner);if(observed.length&&observed.every(r=>r.status==='complete'))break;await sleep(25)}while(performance.now()<deadline);
    actualRows.push({correlationKey:k,rows:observed,...(c.readback==='conflict'?{projection:readRows(k,owner,'job_projection')}:{})});
   }receipts.push({jobStatus:job.status,evidence:ev});
  }
  if(referenceSnapshot){
   const impactStart=performance.now(),afterGuidance=await api(p+'/guidance');
   comparison=await api(p+'/comparison','POST',{referenceSnapshotId:referenceSnapshot.snapshotId,candidateSnapshotId:snapshot.snapshotId});
   const keys=x=>new Set(x.candidates.filter(y=>['route','durable_effect'].includes(y.kind)).map(y=>[y.kind,y.method,y.path,y.file].join('|')));
   const oldKeys=keys(referenceDiscovery),newKeys=keys(discovered);
   const added=[...newKeys].filter(x=>!oldKeys.has(x)),removed=[...oldKeys].filter(x=>!newKeys.has(x));
   const refFields=referenceSnapshot.proposal?.fields??{},changedProposalFields=Object.keys(proposed).filter(k=>JSON.stringify(proposed[k]?.value)!==JSON.stringify(refFields[k]?.value));
   const guidanceTexts=(arr,digest)=>arr.guidance.filter(x=>x.revisionDigest===digest||x.revision_digest===digest).map(x=>x.wording);
   const oldWording=guidanceTexts(referenceGuidance,referenceSnapshot.digest),newWording=guidanceTexts(afterGuidance,snapshot.digest);
   impactSelection={elapsedMs:performance.now()-impactStart,changedProposalFields,added,removed,oldWording,newWording,expectedChangedFields:Object.keys(c.changes??{}),method:'actual returned proposal/source-candidate/guidance deltas; no automated semantic impact claim'};
  }
  return {id:c.id,strategy,targetPatchMs,targetChangedFiles:files.filter(f=>f.content!==referenceFiles.find(o=>o.path===f.path)?.content).map(f=>f.path),baseline,proposalMs,onboardingMs,bindingConfigurationMs,assistedAccepted,manualFields,manualRuntimeFields:['absolute target entry','loopback URL','absolute disposable database','request body and owner scope','approved operation','exact revision and consent'],approvalActions:2,proposal:proposed,changedConfigFields:Object.keys(c.changes??{}),snapshotDigest:snapshot.digest,executionMs,status:detail.status,verdict:detail.verdict,conclusion:detail.conclusion,runnerError,physicalRows:actualRows,receipts,report:report.machine,comparison,impactSelection,releaseImpact,wallMs:performance.now()-begin};
 } finally {
  if(child&&child.exitCode===null){const ex=once(child,'exit');child.kill('SIGTERM');await ex;}
  if(target&&target.exitCode===null){const ex=once(target,'exit');target.kill('SIGTERM');await ex;}
  control?.closeAllConnections();control?.close();await setup?.db?.destroy();rmSync(dir,{recursive:true,force:true});
 }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
const results=[];
for(const c of plan)for(const strategy of selection==='maintenance'?['conventional','reviewed','assisted']:['reviewed']){
 try{results.push(await runAsyncDocumentCase(c,strategy));}catch(e){results.push({id:c.id,strategy,status:'harness-error',error:String(e)});}
 console.log(c.id,strategy,results.at(-1).verdict??results.at(-1).baseline?.verdict??results.at(-1).error);
 if(output)writeFileSync(output,JSON.stringify({schema:1,scope:selection,sourceSha256:sha(baseSources[0].content),node:process.version,results},null,2)+'\n');
}
if(results.some(r=>r.status==='harness-error'))process.exitCode=1;
}
