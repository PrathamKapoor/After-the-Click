import assert from 'node:assert/strict';
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const ORIGIN='http://localhost:4174', sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fixture=resolve('fixtures/independent-reservation-express');
const entry=join(fixture,'server.mjs');
if(!existsSync(join(fixture,'node_modules/express/package.json')))throw new Error('Install pinned fixture dependencies: npm --prefix fixtures/independent-reservation-express ci --ignore-scripts --no-audit --no-fund');
const manifest=JSON.parse(readFileSync(join(fixture,'package.json'),'utf8'));
assert.equal(JSON.parse(readFileSync(join(fixture,'node_modules/express/package.json'),'utf8')).version,manifest.dependencies.express);
const files=['server.mjs','package.json'].map(path=>({path,content:readFileSync(join(fixture,path),'utf8')}));
const projectStart=Date.now();
async function run(mode){
 const began=Date.now(),dir=mkdtempSync(join(tmpdir(),'atc-onboard-express-'));
 let child,target,control,setup;
 try{
   setup=createAuthSetup({environment:{databaseUrl:'sqlite-memory://onboard',googleClientId:'qa-id',googleClientSecret:'qa-secret',authSecret:'qa-local-only-long-secret',allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:ORIGIN},databaseConfig:{sqliteFile:':memory:'}});
   await initializeAuthStorage(setup);
   const sign=await setup.auth.handler(new Request(ORIGIN+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email:randomUUID()+'@local.qa',password:'Str0ngPass!x',name:'Onboarding QA'})}));
   assert.equal(sign.status,200);const cookie=sign.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
   const api=async(path,method='GET',body)=>{const req=new Request(ORIGIN+path,{method,headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)});const r=await handleWorkspaceRequest(setup,req),j=await r.json();assert.ok(r.status<400,path+': '+JSON.stringify(j));return j;};
   const {workspaces}=await api('/api/workspace/overview');
   const project=await api('/api/workspace/workspaces/'+workspaces[0].id+'/projects','POST',{name:'Independent Express reservation '+mode});
   const p='/api/workspace/projects/'+project.id;
   const importedAt=Date.now();
   const snapshot=await api(p+'/source','POST',{files});
   const proposal=snapshot.proposal;
   assert.ok(proposal);assert.equal(proposal.reviewState,'draft');assert.equal(proposal.bindingDraft.consent,false);
   assert.equal(proposal.fields.scriptSha256.value,createHash('sha256').update(files[0].content).digest('hex'));
   assert.deepEqual((await api(p+'/source')).proposal,proposal);
   const proposalMs=Date.now()-importedAt,fieldSummary=Object.fromEntries(Object.entries(proposal.fields).map(([name,f])=>[name,{status:f.status,value:f.value}]));
   assert.equal(proposal.fields.endpoint.value,'/reservations');assert.equal(proposal.fields.method.value,'POST');
   assert.equal(proposal.fields.table.value,'reservations');assert.equal(proposal.fields.idColumn.value,'id');
   assert.equal(proposal.fields.correlationColumn.value,'request_id');assert.equal(proposal.fields.correlationField.value,'request_id');
   assert.equal(proposal.fields.databaseFile.value,'reservations.sqlite');
   // Review and accept exact static fields, and explicitly authorize startup in
   // this disposable directory. Ephemeral bound port is a manual runtime fact.
   const reviewed={promise:'Same request identity must not produce a second reservation',obligationKind:'at_most_once'};
   await api(p+'/obligations','POST',{snapshotId:snapshot.snapshotId});
   const obligation=(await api(p+'/obligations')).obligations.find(o=>o.kind===reviewed.obligationKind);
   assert.ok(obligation);await api(p+'/obligations/'+obligation.id,'POST',{decision:'approved'});
   target=spawn(process.execPath,[entry,...(mode==='seeded-duplicate'?['--seeded-duplicate']:[])],{cwd:dir,env:{PATH:'/usr/bin:/bin'},stdio:['ignore','pipe','pipe']});
   const started=await new Promise((r,j)=>{let out='';const timeout=setTimeout(()=>j(new Error('fixture startup timed out')),5000);target.stdout.on('data',c=>{out+=c;try{const b=JSON.parse(out);if(b.ready){clearTimeout(timeout);r(b);}}catch{}});target.once('exit',code=>{clearTimeout(timeout);j(new Error('fixture exited '+code));});});
   const baseUrl='http://127.0.0.1:'+started.port;
   const ready=await fetch(baseUrl+'/health');assert.equal(ready.status,200);
   const sqlite={file:join(dir,proposal.fields.databaseFile.value),table:proposal.fields.table.value,idColumn:proposal.fields.idColumn.value,correlationColumn:proposal.fields.correlationColumn.value};
   const database=new DatabaseSync(sqlite.file);database.prepare('INSERT INTO reservations VALUES (?,?)').run('unrelated-fixture','foreign-key');database.close();
   await api(p+'/bindings','POST',{revisionDigest:proposal.revisionDigest,repositoryRef:'local/independent-reservation-express',runnerSelection:'local',startupManifest:JSON.stringify(['node',entry,...(mode==='seeded-duplicate'?['--seeded-duplicate']:[])]),readinessCheck:baseUrl+'/health',authorizedEndpoints:proposal.bindingDraft.authorizedEndpoints,collectorConfig:JSON.stringify({version:1,scriptSha256:proposal.fields.scriptSha256.value,...(mode==='withheld'?{readbacks:[]}:{sqlite}),http:{baseUrl,endpoint:proposal.fields.endpoint.value,correlationField:proposal.fields.correlationField.value,responseCorrelationField:'request_id',outcomeIdField:proposal.fields.outcomeIdField.value,body:{},scenario:'sequential-retry',timeoutMs:1500}}),runtimeBudgetMs:15000,consent:true});
   const onboardingMs=Date.now()-began;
   const run=await api(p+'/investigation-runs','POST',{obligationId:obligation.id,budgetCents:200});
   const reg=await api(p+'/runners','POST',{});
   control=createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;const answer=await handleRunnerRequest(setup,new Request(ORIGIN+req.url,{method:req.method,headers:{'content-type':'application/json',authorization:req.headers.authorization??''},body:body||undefined}));res.writeHead(answer.status,{'content-type':'application/json'});res.end(await answer.text());});
   await new Promise(r=>control.listen(0,'127.0.0.1',r));
   child=spawn(process.execPath,['scripts/atc-runner.mjs'],{env:{...process.env,ATC_CONTROL_PLANE:'http://127.0.0.1:'+control.address().port,ATC_RUNNER_TOKEN:reg.token,ATC_RUNNER_POLL_MS:'50'},stdio:['ignore','pipe','pipe']});child.stdout.resume();child.stderr.resume();
   await api(p+'/investigation-runs/'+run.id+'/advance','POST');
   let detail;for(let i=0;i<100;i++){await sleep(100);await api(p+'/investigation-runs/'+run.id+'/advance','POST');detail=await api(p+'/investigation-runs/'+run.id);if(['complete','failed','cancelled'].includes(detail.status))break;}
   assert.equal(detail.status,'complete');
   const jobs=await setup.db.selectFrom('execution_jobs').where('project_id','=',project.id).selectAll().execute();assert.equal(jobs.length,1);
   const evidence=(await api(p+'/jobs/'+jobs[0].id+'/evidence')).evidence.map(r=>({...r,payload:JSON.parse(r.payload)}));
   const observed=evidence.find(r=>r.collector==='http');assert.ok(observed);assert.equal(observed.payload.attempts.length,2);
   // Independent SQL baseline: use the generated key only, not evaluator counts.
   const baseline=new DatabaseSync(sqlite.file,{readOnly:true});
   const rows=baseline.prepare('SELECT id FROM reservations WHERE request_id=? ORDER BY id').all(observed.payload.correlationKey);const foreign=baseline.prepare("SELECT count(*) n FROM reservations WHERE request_id='foreign-key'").get().n;baseline.close();
   assert.equal(rows.length,mode==='seeded-duplicate'?2:1);assert.equal(foreign,1);
   const expected=mode==='withheld'?'unresolved':mode==='seeded-duplicate'?'contradicted':'supported';
   assert.equal(detail.verdict,expected,detail.conclusion);
   assert.equal(evidence.filter(r=>r.collector==='sqlite').length,mode==='withheld'?0:1);
   return {mode,proposalMs,onboardingMs,executionMs:Date.now()-began-onboardingMs,verdict:detail.verdict,independentSqlCount:rows.length,unrelatedExcluded:foreign,sourceDigest:snapshot.digest,fieldSummary,acceptedFields:['runtime','startupArgv','scriptSha256','endpoint','method','databaseType','databaseFile','table','idColumn','correlationColumn','correlationField','outcomeIdField','obligationKind','collector','scenarios'],manualFields:['absolute reviewed checkout','ephemeral loopback URL and readiness','absolute disposable database file','request body','responseCorrelationField','human-reviewed promise/obligation','explicit consent','fixture mutation switch / withheld readback policy'],missingPrerequisites:proposal.missingPrerequisites};
 } finally {child?.kill('SIGKILL');target?.kill('SIGTERM');control?.closeAllConnections();control?.close();await setup?.db?.destroy();await sleep(100);rmSync(dir,{recursive:true,force:true});}
}
const results=[];for(const mode of ['safe','seeded-duplicate','withheld'])results.push(await run(mode));
console.log(JSON.stringify({durationMs:Date.now()-projectStart,results},null,2));
