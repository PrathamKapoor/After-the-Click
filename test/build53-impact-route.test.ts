import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAuthSetup,initializeAuthStorage} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,resolveSession} from '../src/platform/workspace-http.ts';

test('local impact route requires matching authenticated operator and exact Git revisions',async()=>{
 const repo=mkdtempSync(join(tmpdir(),'atc-impact-route-'));
 const git=(...args:string[])=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
 const envKeys=['ATC_IMPACT_REPO','ATC_IMPACT_USER_ID','VERCEL','VERCEL_ENV'] as const;
 const previous=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
 const setup=createAuthSetup({environment:{databaseUrl:'sqlite-memory://test',googleClientId:'test-client',googleClientSecret:'test-secret',authSecret:'test-secret-for-unit-only-12345678',publicOrigin:'http://localhost:4174',allowTestPasswordAuth:true,rateLimitEnabled:false},databaseConfig:{sqliteFile:':memory:'}});
 assert.equal(setup.available,true);if(!setup.available)throw Error('test auth unavailable');
 const url='http://localhost:4174';
 const body=(payload:unknown,cookie?:string,host=url)=>new Request(host+'/api/workspace/release-impact',{method:'POST',headers:{'content-type':'application/json',origin:host,...(cookie?{cookie}:{})},body:JSON.stringify(payload)});
 try{
  await initializeAuthStorage(setup);
  git('init','-q');git('config','user.name','PrathamKapoor');git('config','user.email','77502608+PrathamKapoor@users.noreply.github.com');
  writeFileSync(join(repo,'app.js'),'export const handler=()=>1;');git('add','app.js');git('commit','-qm','base');const base=git('rev-parse','HEAD');
  writeFileSync(join(repo,'app.js'),'export const handler=()=>2;');git('commit','-qam','change');const candidate=git('rev-parse','HEAD');
  const payload={baseRevision:base,candidateRevision:candidate,mode:'impact',obligations:[{id:'one',wording:'one submission',operation:'POST /submit',sourcePaths:['app.js'],reviewedRevision:base}]};
  assert.equal((await handleWorkspaceRequest(setup,body(payload))).status,401);
  const sign=await setup.auth.handler(new Request(url+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin:url},body:JSON.stringify({email:'local-impact@example.com',name:'Local fixture',password:'StrongPass1!x'})}));
  assert.equal(sign.status,200);const cookie=sign.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  const actor=await resolveSession(setup,body(payload,cookie));assert.ok(actor);
  delete process.env.ATC_IMPACT_REPO;delete process.env.ATC_IMPACT_USER_ID;delete process.env.VERCEL;delete process.env.VERCEL_ENV;
  assert.equal((await handleWorkspaceRequest(setup,body(payload,cookie))).status,503);
  process.env.ATC_IMPACT_REPO=repo;process.env.ATC_IMPACT_USER_ID='another-account';
  assert.equal((await handleWorkspaceRequest(setup,body(payload,cookie))).status,403);
  process.env.ATC_IMPACT_USER_ID=actor.user.id;
  assert.equal((await handleWorkspaceRequest(setup,body({...payload,repoPath:repo},cookie))).status,400);
  assert.equal((await handleWorkspaceRequest(setup,body({...payload,baseRevision:'HEAD'},cookie))).status,400);
  const ok=await handleWorkspaceRequest(setup,body(payload,cookie));assert.equal(ok.status,200,await ok.clone().text());const report=await ok.json() as any;assert.equal(report.baseRevision,base);assert.equal(report.candidateRevision,candidate);assert.equal(report.obligations[0].selected,true);
  process.env.VERCEL_ENV='preview';assert.equal((await handleWorkspaceRequest(setup,body(payload,cookie))).status,503);
 }finally{for(const k of envKeys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}await setup.db.destroy();rmSync(repo,{recursive:true,force:true});}
});
