// Build 48 independent end-to-end controls using a tiny synthetic reservation
// endpoint, not the existing commerce sealed scenarios or any user data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ORIGIN='http://localhost:4174';
const listen=server=>new Promise(r=>server.listen(0,'127.0.0.1',r));
async function exercise(t,{scenario,mode}) {
 const dir=mkdtempSync(join(tmpdir(),'atc-qa-reservation-'));
 let child,control,target,setup,dbA,dbB;
 t.after(async()=>{child?.kill('SIGKILL');control?.closeAllConnections();target?.closeAllConnections();control?.close();target?.close();dbA?.close();dbB?.close();await setup?.db?.destroy();rmSync(dir,{recursive:true,force:true});});
 const one=join(dir,'one.sqlite'),two=join(dir,'two.sqlite'),missing=join(dir,'missing.sqlite'),driver=join(dir,'fixture-stub.mjs');
 writeFileSync(driver,'// Reviewed synthetic source marker; direct runner must not execute this script\nthrow new Error("Unexpected child execution");\n');
 dbA=new DatabaseSync(one);dbB=new DatabaseSync(two);
 for(const db of [dbA,dbB])db.exec('CREATE TABLE holds(id TEXT PRIMARY KEY, request_key TEXT NOT NULL)');
 dbA.prepare('INSERT INTO holds VALUES (?,?)').run('foreign-a','unrelated');dbB.prepare('INSERT INTO holds VALUES (?,?)').run('foreign-b','unrelated');
 let active=0,maxActive=0,total=0;const keys=[];
 target=createServer(async(req,res)=>{
   if(req.method!=='POST'||req.url!=='/holds'){res.statusCode=404;res.end();return;}
   let body='';for await(const c of req)body+=c;
   const key=JSON.parse(body).request_id;keys.push(key);
   total++;active++;maxActive=Math.max(maxActive,active);
   await sleep(70);
   let row=dbA.prepare('SELECT id FROM holds WHERE request_key=?').get(key);
   if(!row||mode==='duplicate'){
      const id='hold-'+randomUUID();dbA.prepare('INSERT INTO holds VALUES (?,?)').run(id,key);
      dbB.prepare('INSERT INTO holds VALUES (?,?)').run(mode==='conflict'?'disputed-'+id:id,key);
      row={id};
   }
   active--;res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:row.id,request_id:key}));
 });
 await listen(target);
 setup=createAuthSetup({environment:{databaseUrl:'sqlite-memory://qa',googleClientId:'qa-id',googleClientSecret:'qa-secret',authSecret:'qa-local-only-long-secret',allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:ORIGIN},databaseConfig:{sqliteFile:':memory:'}});
 await initializeAuthStorage(setup);
 const sign=await setup.auth.handler(new Request(ORIGIN+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email:randomUUID()+'@local.qa',password:'Str0ngPass!x',name:'Independent QA'})}));
 assert.equal(sign.status,200);
 const cookie=sign.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const api=async(path,method='GET',body)=>{
   const req=new Request(ORIGIN+path,{method,headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)});
   const r=await handleWorkspaceRequest(setup,req),j=await r.json();assert.ok(r.status<400,path+': '+JSON.stringify(j));return j;
 };
 const {workspaces}=await api('/api/workspace/overview');
 const project=await api('/api/workspace/workspaces/'+workspaces[0].id+'/projects','POST',{name:'Independent reservation '+scenario});
 const p='/api/workspace/projects/'+project.id;
 const snapshot=await api(p+'/source','POST',{files:[{path:'server.js',content:"app.post('/holds', reserve);\ndb.prepare('INSERT INTO holds (id) VALUES (?)').run('x');\n"}]});
 await api(p+'/obligations','POST',{snapshotId:snapshot.snapshotId});
 const obligation=(await api(p+'/obligations')).obligations.find(o=>o.kind==='at_most_once');
 assert.ok(obligation,'at-most-once candidate present');
 await api(p+'/obligations/'+obligation.id,'POST',{decision:'approved'});
 const readbacks=[{id:'primary',kind:'sqlite',file:one,table:'holds',idColumn:'id',correlationColumn:'request_key'},
 {id:'mirror',kind:'sqlite',file:mode==='unavailable'?missing:two,table:'holds',idColumn:'id',correlationColumn:'request_key'}];
 await api(p+'/bindings','POST',{revisionDigest:snapshot.digest,repositoryRef:'synthetic/localhost',runnerSelection:'local',startupManifest:JSON.stringify(['node',driver]),readinessCheck:'already-running disposable server',authorizedEndpoints:JSON.stringify(['POST /holds']),collectorConfig:JSON.stringify({version:1,scriptSha256:createHash('sha256').update(readFileSync(driver)).digest('hex'),readbacks,http:{baseUrl:'http://127.0.0.1:'+target.address().port,endpoint:'/holds',scenario,correlationField:'request_id',responseCorrelationField:'request_id',outcomeIdField:'id',body:{},timeoutMs:1500}}),runtimeBudgetMs:15000,consent:true});
 const run=await api(p+'/investigation-runs','POST',{obligationId:obligation.id,budgetCents:200});
 const reg=await api(p+'/runners','POST',{});
 control=createServer(async(req,res)=>{
   let body='';for await(const c of req)body+=c;
   const answer=await handleRunnerRequest(setup,new Request(ORIGIN+req.url,{method:req.method,headers:{'content-type':'application/json',authorization:req.headers.authorization??''},body:body||undefined}));
   res.writeHead(answer.status,{'content-type':'application/json'});res.end(await answer.text());
 });
 await listen(control);
 child=spawn(process.execPath,['scripts/atc-runner.mjs'],{env:{...process.env,ATC_CONTROL_PLANE:'http://127.0.0.1:'+control.address().port,ATC_RUNNER_TOKEN:reg.token,ATC_RUNNER_POLL_MS:'50'},stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',c=>stderr+=c);child.stdout.resume();
 await api(p+'/investigation-runs/'+run.id+'/advance','POST');
 let detail;
 for(let i=0;i<100;i++){
   await sleep(100);
   await api(p+'/investigation-runs/'+run.id+'/advance','POST');
   detail=await api(p+'/investigation-runs/'+run.id);
   if(['complete','failed','cancelled'].includes(detail.status))break;
 }
 assert.equal(detail.status,'complete',stderr);
 const jobs=await setup.db.selectFrom('execution_jobs').where('project_id','=',project.id).selectAll().execute();assert.equal(jobs.length,1,'no substitute/automatic repeated experiment');
 const evidence=(await api(p+'/jobs/'+jobs[0].id+'/evidence')).evidence.map(r=>({...r,payload:JSON.parse(r.payload)}));
 const physical=db=>db.prepare('SELECT id,request_key FROM holds WHERE request_key<>? ORDER BY id').all('unrelated');
 const observedA=physical(dbA),observedB=physical(dbB);
 assert.equal(new Set(keys).size,1,'one generated identity');
 assert.equal(observedA.length,mode==='duplicate'?total:1);
 assert.equal(observedB.length,observedA.length);
 const http=evidence.find(r=>r.collector==='http');assert.ok(http,'independently observed HTTP evidence');
 const expectedAttempts=scenario==='normal-success'?1:scenario==='concurrent-retries'?3:2;
 assert.equal(total,expectedAttempts);assert.equal(http.payload.attempts.length,expectedAttempts);
 assert.equal(http.payload.scenario,scenario);
 assert.equal(http.payload.dispatchOverlap,['double-click','concurrent-retries'].includes(scenario));
 assert.equal(maxActive,['double-click','concurrent-retries'].includes(scenario)?expectedAttempts:1,'target independently observed actual server overlap');
 assert.ok(detail.steps.some(s=>s.kind==='plan'&&String(s.detail).includes(scenario)));
 const primary=evidence.filter(r=>r.collector==='sqlite');
 assert.equal(primary.length,mode==='unavailable'?1:2);
 assert.ok(primary.every(r=>r.completeness==='full'&&r.payload.beforeCount===0&&r.payload.afterCount===observedA.length));
 const byId=new Map(primary.map(r=>[r.payload.collectorId,r.payload.rows.map(x=>x.id).sort()]));
 assert.deepEqual(byId.get('primary'),observedA.map(x=>x.id).sort());
 if(mode!=='unavailable')assert.deepEqual(byId.get('mirror'),observedB.map(x=>x.id).sort());
 if(mode==='unavailable')assert.ok(evidence.some(r=>r.collector==='events'&&r.payload.event==='collector-unavailable'));
 const expected=mode==='conflict'?'unresolved':mode==='duplicate'?'contradicted':'supported';
 console.log(JSON.stringify({scenario,mode,physicalA:observedA.length,physicalB:observedB.length,requests:total,maxActive,observedCollectors:primary.length,verdict:detail.verdict}));
 assert.equal(detail.verdict,expected,detail.conclusion);
}
for(const input of [{scenario:'normal-success',mode:'agree'},{scenario:'sequential-retry',mode:'unavailable'},{scenario:'double-click',mode:'conflict'},{scenario:'concurrent-retries',mode:'duplicate'}])test('Independent reservation QA: '+input.scenario+'/'+input.mode,{timeout:25000},t=>exercise(t,input));
