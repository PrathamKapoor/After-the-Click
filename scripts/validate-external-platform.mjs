/** Build 38: run sealed external cases through the actual local generic platform.
 * No expected oracle import, no hardcoded verdict, no target-produced durability evidence.
 */
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, handleRunnerRequest } from '../src/platform/workspace-http.ts';
import { openFixture, cases } from './external-validation-fixture.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { once } from 'node:events';

const ORIGIN='http://localhost:4174';
const sourcePath=fileURLToPath(new URL('../fixtures/external-validation/checkout.py',import.meta.url));
const clientPath=fileURLToPath(new URL('../fixtures/external-validation/attempts.mjs',import.meta.url));
const sha=content=>createHash('sha256').update(content).digest('hex');
const source=await readFile(sourcePath,'utf8');
const scriptSha256=sha(await readFile(clientPath));
const start=performance.now();
const setup=createAuthSetup({environment:{databaseUrl:'sqlite-memory://local-validation',googleClientId:'local-demo-client',googleClientSecret:'local-demo-secret',authSecret:'synthetic-local-demo-secret',allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:ORIGIN},databaseConfig:{sqliteFile:':memory:'}});
await initializeAuthStorage(setup);
const signUp=await setup.auth.handler(new Request(ORIGIN+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email:'validation-'+Date.now()+'@local.demo',password:'SyntheticPass123!',name:'Local independent validation'})}));
if(!signUp.ok) throw Error('Unable to create synthetic local account');
const cookies=signUp.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
const api=async(p,m='GET',body)=>{
  const res=await handleWorkspaceRequest(setup,new Request(ORIGIN+p,{method:m,headers:{'content-type':'application/json',cookie:cookies},body:body===undefined?undefined:JSON.stringify(body)}));
  const j=await res.json();
  if(!res.ok) throw Error(m+' '+p+' '+res.status+' '+JSON.stringify(j));
  return j;
};
const overview=await api('/api/workspace/overview');
const ws=overview.workspaces[0].id;
const control=createServer(async(req,res)=>{
  try {
    const parts=[]; for await(const chunk of req) parts.push(chunk);
    const answer=await handleRunnerRequest(setup,new Request(ORIGIN+new URL(req.url,'http://127.0.0.1').pathname,{method:req.method,headers:{'content-type':'application/json',authorization:req.headers.authorization??''},body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(parts).toString('utf8')}));
    res.writeHead(answer.status,{'content-type':'application/json'}); res.end(await answer.text());
  } catch {res.writeHead(500);res.end('runner control error');}
});
await new Promise(r=>control.listen(0,'127.0.0.1',r));
const controlUrl='http://127.0.0.1:'+control.address().port;
const results=[];
try {
  for (const c of cases) {
    const fixture=await openFixture(c);
    let child;
    const onboardingStart=performance.now();
    try {
      const project=await api('/api/workspace/workspaces/'+ws+'/projects','POST',{name:'External sealed '+c.id});
      const p='/api/workspace/projects/'+project.id;
      const snapshot=await api(p+'/source','POST',{origin:'upload',files:[{path:'checkout.py',content:source},...(c.evidence==='conflicting'?[{path:'conflicting-replica.sql',content:await readFile(new URL('../fixtures/external-validation/conflicting-replica.sql',import.meta.url),'utf8')}]:[])]});
      await api(p+'/obligations','POST',{snapshotId:snapshot.snapshotId??snapshot.id});
      const all=await api(p+'/obligations');
      const target=all.obligations.find(o=>o.kind==='duplicate_resource'&&o.operation==='INSERT');
      if(!target) throw Error('No actual relational INSERT discovered; manual onboarding API needed');
      await api(p+'/obligations/'+target.id,'POST',{decision:'approved'});
      const sqlite={file:c.evidence==='unavailable'?fixture.dbPath+'.missing':fixture.dbPath,table:'purchases',idColumn:'id',correlationColumn:'request_id',fixedScope:{column:'customer',value:c.input.customer}};
      const config=c.evidence==='withheld'?[]:c.evidence==='conflicting'?{version:1,scriptSha256,readbacks:[{id:'primary',kind:'sqlite',...sqlite},{id:'reporting_projection',kind:'sqlite',...sqlite,table:'purchase_replica'}]}:{version:1,scriptSha256,sqlite};
      // The specific source file is real Python. Static stdlib HTTP route discovery is not supported;
      // approved mapping is the explicitly selected INSERT obligation + authorized POST checkout.
      await api(p+'/bindings','POST',{revisionDigest:snapshot.digest,repositoryRef:'independent-external-checkout',runnerSelection:'local',startupManifest:JSON.stringify([process.execPath,clientPath,'--url',fixture.url,'--input',JSON.stringify(c.input),...(c.unrelated?['--unrelated']:[])]),readinessCheck:'loopback HTTP /health',authorizedEndpoints:JSON.stringify(['POST /checkout']),collectorConfig:JSON.stringify(config),runtimeBudgetMs:30000,consent:true});
      const onboardingMs=performance.now()-onboardingStart;
      const run=await api(p+'/investigation-runs','POST',{obligationId:target.id,budgetCents:200});
      await api(p+'/investigation-runs/'+run.id+'/advance','POST');
      const reg=await api(p+'/runners','POST',{capabilities:['node','exec-manifest','evidence-v1']});
      const begin=performance.now();
      child=spawn(process.execPath,['scripts/atc-runner.mjs'],{env:{...process.env,ATC_CONTROL_PLANE:controlUrl,ATC_RUNNER_TOKEN:reg.token,ATC_RUNNER_POLL_MS:'100'},stdio:['ignore','ignore','pipe']});
      let runnerError=''; child.stderr.on('data',d=>runnerError+=d.toString().slice(0,1000));
      let detail;
      for(let i=0;i<150;i++){
        await new Promise(r=>setTimeout(r,200));
        await api(p+'/investigation-runs/'+run.id+'/advance','POST').catch(()=>null);
        detail=await api(p+'/investigation-runs/'+run.id);
        if(['complete','failed','cancelled'].includes(detail.status))break;
      }
      const evidenceReport=await api(p+'/investigation-runs/'+run.id+'/report').catch(()=>null);
      const physicalRows=fixture.readAll();
      results.push({id:c.id,discovered:snapshot.candidates.map(x=>({kind:x.kind,method:x.method,path:x.path})),obligation:{kind:target.kind,title:target.title,operation:target.operation},snapshotDigest:snapshot.digest,setupMs:fixture.setupMs,onboardingMs,investigationMs:performance.now()-begin,status:detail?.status,verdict:detail?.verdict,conclusion:detail?.conclusion,runnerError,evidenceReport:evidenceReport?.machine??null,physicalRows,...(c.evidence==='conflicting'?{replicaRows:fixture.readReplica()}: {})});
    } catch(e){results.push({id:c.id,status:'harness-error',reason:String(e),physicalRows:fixture.readAll()});}
    finally{if(child){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}await fixture.cleanup();}
    console.log(c.id,results.at(-1).status,results.at(-1).verdict??results.at(-1).reason);
    if(process.argv[2])await writeFile(process.argv[2],JSON.stringify({sourceSha256:sha(source),clientSha256:scriptSha256,node:process.version,elapsedMs:performance.now()-start,results},null,2)+'\n');
  }
} finally {control.close(); await setup.db.destroy();}
if(!process.argv[2])console.log(JSON.stringify(results,null,2));
