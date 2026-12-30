/** Build 38: real StudyPilot practice-evidence integration, isolated target files. */
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
import {execFileSync,spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
import {once} from 'node:events';

const [checkout,output,workflow='practice']=process.argv.slice(2);
if(!['practice','memory-save'].includes(workflow))throw Error('Unknown StudyPilot workflow');
const memory=workflow==='memory-save';
const pythonExecutable=execFileSync('python3',['-c','import sys; print(sys.executable)'],{encoding:'utf8'}).trim();
if(!checkout||!output)throw Error('Usage: node scripts/validate-studypilot-platform.mjs STUDYPILOT_CHECKOUT RESULT_JSON');
const src=resolve(checkout);
const revision=execFileSync('git',['-C',src,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const expected='e72cb0df0724f1108d12ae4c3a289600a9422fa6';
if(revision!==expected)throw Error('Review integration for changed StudyPilot revision');
const sha=v=>createHash('sha256').update(v).digest('hex');
const origin='http://localhost:4174';
const driver=fileURLToPath(new URL(memory?'./studypilot-change-attempts.py':'./studypilot-attempts.py',import.meta.url));
const scriptSha256=sha(await readFile(driver));
const sourceNames=['server.py','carry.py','practice.py','guide.py','sources.py','studyfiles.py','desktop_agent.py','agents.py','privacy.py'];
const original=Object.fromEntries(await Promise.all(sourceNames.map(async path=>[path,execFileSync('git',['-C',src,'show',revision+':'+path],{encoding:'utf8'})])));
const results=[],start=performance.now();
const setup=createAuthSetup({environment:{databaseUrl:'sqlite-memory://studypilot-validation',googleClientId:'local-demo-client',googleClientSecret:'local-demo-secret',authSecret:'synthetic-local-demo-secret',allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:origin},databaseConfig:{sqliteFile:':memory:'}});
await initializeAuthStorage(setup);
const signup=await setup.auth.handler(new Request(origin+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'study-'+Date.now()+'@local.demo',password:'SyntheticPass123!',name:'Local StudyPilot validation'})}));
if(!signup.ok)throw Error('Local validation signup failed');
const cookies=signup.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
async function api(p,m='GET',body){const r=await handleWorkspaceRequest(setup,new Request(origin+p,{method:m,headers:{'content-type':'application/json',cookie:cookies},body:body===undefined?undefined:JSON.stringify(body)}));const j=await r.json();if(!r.ok)throw Error(m+' '+p+' '+r.status+' '+JSON.stringify(j));return j}
const ws=(await api('/api/workspace/overview')).workspaces[0].id;
const control=createServer(async(req,res)=>{
  try{const parts=[];for await(const piece of req)parts.push(piece);const result=await handleRunnerRequest(setup,new Request(origin+new URL(req.url,'http://127.0.0.1').pathname,{method:req.method,headers:{'content-type':'application/json',authorization:req.headers.authorization??''},body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(parts).toString('utf8')}));res.writeHead(result.status,{'content-type':'application/json'});res.end(await result.text());}
  catch{res.writeHead(500);res.end('runner control error');}
});
await new Promise(r=>control.listen(0,'127.0.0.1',r));
const controlUrl='http://127.0.0.1:'+control.address().port;
try{
for(const scenario of ['baseline',memory?'stale-revision-mutant':'duplicate-receipt-mutant','withheld-readback']){
  const directory=await mkdtemp(join(tmpdir(),'atc-studypilot-')),target=join(directory,'source'),standalone=join(directory,'direct');await mkdir(target);await mkdir(standalone);
  let child;
  try{
    const files={...original};
    if(scenario==='stale-revision-mutant'){
      const anchor='if rev != (last[0] if last else 0):';
      if(files['carry.py'].split(anchor).length!==2)throw Error('Stale revision mutant anchor changed');
      files['carry.py']=files['carry.py'].replace(anchor,'if False:');
    }
    if(scenario==='duplicate-receipt-mutant'){
      if(files['carry.py'].split('receipt TEXT UNIQUE').length!==2)throw Error('Mutant precondition changed');
      files['carry.py']=files['carry.py'].replace('receipt TEXT UNIQUE','receipt TEXT');
    }
    for(const [path,content] of Object.entries(files))await writeFile(join(target,path),content);
    const directOwner='synthetic-'+randomUUID();
    const directStart=performance.now();
    const direct=spawnSync(pythonExecutable,[driver,'--source',target,'--correlation-key',directOwner],{cwd:standalone,env:{PATH:process.env.PATH,ATC_WORK_DIR:standalone},encoding:'utf8',timeout:10000});
    if(direct.status!==0)throw Error('Direct conventional baseline failed: '+direct.stderr);
    const db=new DatabaseSync(join(standalone,'study.db'),{readOnly:true});
    let directRows;try{directRows=memory?db.prepare("SELECT id FROM events WHERE owner=? AND action='save' ORDER BY id").all(directOwner):db.prepare('SELECT rowid AS id FROM evidence WHERE owner=? AND field=? ORDER BY rowid').all(directOwner,'AVL rotations')}finally{db.close()}
    const conventional={telemetry:JSON.parse(direct.stdout),rowCount:directRows.length,durationMs:performance.now()-directStart};
    const onboarding=performance.now();
    const project=await api('/api/workspace/workspaces/'+ws+'/projects','POST',{name:'StudyPilot '+scenario});
    const p='/api/workspace/projects/'+project.id;
    const snapshot=await api(p+'/source','POST',{origin:'upload',files:Object.entries(files).map(([path,content])=>({path,content}))});
    await api(p+'/obligations','POST',{snapshotId:snapshot.snapshotId});
    const insertLine=files['carry.py'].split('\n').findIndex(line=>line.includes(memory?'INSERT INTO events(owner,action':'INSERT INTO evidence VALUES'))+1;
    const discovered=await api(p+'/source');
    const sourceCandidate=discovered.candidates.find(c=>c.file==='carry.py'&&c.kind==='durable_effect'&&c.method==='INSERT'&&c.line===insertLine);
    const all=await api(p+'/obligations');
    const obligation=all.obligations.find(o=>o.kind==='duplicate_resource'&&o.candidate_id===sourceCandidate?.id);
    if(!obligation)throw Error('Actual practice evidence INSERT was not discovered: '+JSON.stringify(sourceCandidate));
    await api(p+'/obligations/'+obligation.id,'POST',{decision:'approved'});
    const config=scenario==='withheld-readback'?[]:{version:1,scriptSha256,sqlite:{file:'study.db',table:memory?'events':'evidence',idColumn:memory?'id':'rowid',correlationColumn:'owner',fixedScope:memory?{column:'action',value:'save'}:{column:'field',value:'AVL rotations'},fresh:true}};
    await api(p+'/bindings','POST',{revisionDigest:snapshot.digest,repositoryRef:'PrathamKapoor/StudyPilot@'+revision+(scenario.endsWith('-mutant')?' + local seeded mutant':''),runnerSelection:'local',startupManifest:JSON.stringify([pythonExecutable,driver,'--source',target]),readinessCheck:'isolated Python loopback server',authorizedEndpoints:JSON.stringify(['POST /api/change','POST /api/practice/grade','POST /api/practice/save']),collectorConfig:JSON.stringify(config),runtimeBudgetMs:30000,consent:true});
    const onboardingMs=performance.now()-onboarding;
    const run=await api(p+'/investigation-runs','POST',{obligationId:obligation.id,budgetCents:200});
    await api(p+'/investigation-runs/'+run.id+'/advance','POST');
    const reg=await api(p+'/runners','POST',{capabilities:['node','exec-manifest','evidence-v1']});
    const begin=performance.now();
    child=spawn(process.execPath,['scripts/atc-runner.mjs'],{env:{...process.env,ATC_CONTROL_PLANE:controlUrl,ATC_RUNNER_TOKEN:reg.token,ATC_RUNNER_POLL_MS:'100'},stdio:['ignore','ignore','pipe']});
    let runnerError='';child.stderr.on('data',d=>runnerError+=d.toString().slice(0,1000));
    let detail;
    for(let i=0;i<150;i++){await new Promise(r=>setTimeout(r,200));await api(p+'/investigation-runs/'+run.id+'/advance','POST').catch(()=>null);detail=await api(p+'/investigation-runs/'+run.id);if(['complete','failed','cancelled'].includes(detail.status))break;}
    const report=await api(p+'/investigation-runs/'+run.id+'/report');
    results.push({scenario,sourceRevision:revision,files:Object.fromEntries(Object.entries(files).map(([path,content])=>[path,sha(content)])),sourceCandidate,snapshotDigest:snapshot.digest,obligation:{kind:obligation.kind,title:obligation.title,operation:obligation.operation},onboardingMs,investigationMs:performance.now()-begin,conventional,status:detail.status,verdict:detail.verdict,conclusion:detail.conclusion,runnerError,evidenceReport:report.machine});
  }catch(error){results.push({scenario,status:'harness-error',error:String(error)});}
  finally{if(child){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}await rm(directory,{recursive:true,force:true});}
  console.log(scenario,results.at(-1).status,results.at(-1).verdict??results.at(-1).error);
  await writeFile(output,JSON.stringify({sourceRevision:revision,workflow,python:execFileSync(pythonExecutable,['--version'],{encoding:'utf8'}).trim(),node:process.version,driverSha256:scriptSha256,elapsedMs:performance.now()-start,results},null,2)+'\n');
}
}finally{control.close();await setup.db.destroy();}
const expectedResults=['supported','contradicted','unresolved'];
if(results.some((r,i)=>r.status!=='complete'||r.verdict!==expectedResults[i]))process.exitCode=1;
