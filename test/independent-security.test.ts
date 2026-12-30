// Phases 4–6 · execution mappings, runner control plane, collector SDK.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, resolveSession, handleRunnerRequest } from '../src/platform/workspace-http.ts';
import type { AuthSetup } from '../src/platform/auth.ts';

const ORIGIN = 'http://localhost:4174';
const PASSWORD = 'Str0ngPass!x';

type Available = Extract<AuthSetup, { available: true }>;

interface User { setup: Available; cookies: string; userId: string }

async function createUser(tag: string): Promise<User> {
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://exec-test',
      googleClientId: 'test-client-id', googleClientSecret: 'test-client-secret',
      authSecret: 'test-secret-for-unit-tests-only', allowTestPasswordAuth: true,
      rateLimitEnabled: false, publicOrigin: ORIGIN
    },
    databaseConfig: { sqliteFile: ':memory:' }
  }) as Available;
  await initializeAuthStorage(setup);
  const email = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const response = await setup.auth.handler(new Request(ORIGIN + '/api/auth/sign-up/email', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD, name: 'User ' + tag })
  }));
  assert.equal(response.status, 200);
  const cookies = response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
  const session = await resolveSession(setup, new Request(ORIGIN + '/', { headers: { cookie: cookies } }));
  assert.ok(session);
  return { setup, cookies, userId: session.user.id };
}

function authed(user: { cookies: string }, path: string, init?: { method?: string; body?: unknown }): Request {
  return new Request(ORIGIN + path, {
    method: init?.method ?? 'GET',
    headers: { 'content-type': 'application/json', cookie: user.cookies },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body)
  });
}

async function runnerFetch(setup: Available, token: string, path: string, body: unknown, method = 'POST'): Promise<Response> {
  return await handleRunnerRequest(setup, new Request(ORIGIN + path, {
    method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: body === undefined ? undefined : JSON.stringify(body)
  }));
}

async function fixtureProject(user: User, tag: string): Promise<{ projectId: string; workspaceId: string; snapshotId: string }> {
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Exec ' + tag } }))).json() as { id: string };
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }))).json() as { snapshotId: string };
  return { projectId: project.id, workspaceId, snapshotId: snapshot.snapshotId };
}

const MANIFEST = {
  revisionDigest: 'a'.repeat(64),
  scenario: 'booking pickup',
  steps: [
    { argv: ['node', '-e', 'process.stdout.write("pickup step ok")'], timeoutMs: 30000 },
    {
      argv: ['node', '-e', 'process.stdout.write("evidence step")'],
      producesEvidence: [{ collector: 'events', scope: 'bookings table after run', authority: 'telemetry', uri: '' }]
    }
  ],
  budgets: { totalTimeoutMs: 60000, maxBufferBytes: 1048576 }
};

async function queueApproved(user: User, projectId: string): Promise<Response> {
 const snapshot = await user.setup.db.selectFrom('source_snapshots').select('digest').where('project_id','=',projectId).executeTakeFirstOrThrow();
 const manifest={...MANIFEST,revisionDigest:snapshot.digest};
 const approval = await handleWorkspaceRequest(user.setup,authed(user,'/api/workspace/projects/'+projectId+'/bindings',{method:'POST',body:{revisionDigest:manifest.revisionDigest,startupManifest:JSON.stringify(manifest.steps[0].argv),readinessCheck:'test',authorizedEndpoints:'loopback',collectorConfig:'test',consent:true,approvedManifest:manifest}}));
 assert.equal(approval.status,201);const {id:bindingId}=await approval.json();
 return handleWorkspaceRequest(user.setup,authed(user,'/api/workspace/projects/'+projectId+'/jobs',{method:'POST',body:{manifest,bindingId}}));
}
test('completed job accepts replay and changes durable result', async () => {
  const user = await createUser('replay'); const {projectId} = await fixtureProject(user,'replay');
  const api = (path:string, body:unknown, method='POST') => handleWorkspaceRequest(user.setup,authed(user, '/api/workspace/projects/'+projectId+path,{method,body}));
  const {token} = await (await api('/runners',{})).json();
  const {id} = await (await queueApproved(user,projectId)).json();
  const {lease}=await(await runnerFetch(user.setup,token,'/api/runner/poll',{})).json();
  let r=await runnerFetch(user.setup,token,'/api/runner/jobs/'+id+'/complete',{leaseId:lease.leaseId,ok:true,result:{original:true},evidence:[{collector:'events',payload:{rows:[]}}]});
  assert.equal(r.status,200);
  r=await runnerFetch(user.setup,token,'/api/runner/jobs/'+id+'/complete',{leaseId:lease.leaseId,ok:false,failure:'late duplicate',evidence:[{collector:'events',payload:{rows:[]}}]});
  const reply=await r.json();
  const state=await (await api('/jobs/'+id,undefined,'GET')).json();
  const e=await (await api('/jobs/'+id+'/evidence',undefined,'GET')).json();
  console.log('REPLAY',JSON.stringify({reply,status:state.status,evidence:e.evidence.length}));
  assert.equal(reply.accepted,false,'duplicate completion must not mutate terminal state');
});
test('fresh heartbeat cannot protect old lease', async () => {
  const user=await createUser('lease');const {projectId}=await fixtureProject(user,'lease');
  const api=(path:string,body:unknown)=>handleWorkspaceRequest(user.setup,authed(user,'/api/workspace/projects/'+projectId+path,{method:'POST',body}));
  const a=await (await api('/runners',{})).json(),b=await(await api('/runners',{})).json();
  const {id}=await(await queueApproved(user,projectId)).json();
  await runnerFetch(user.setup,a.token,'/api/runner/poll',{});
  await user.setup.db.updateTable('execution_jobs').set({leased_at:new Date(Date.now()-121000).toISOString(),heartbeat_at:new Date().toISOString(),status:'running'}).where('id','=',id).execute();
  const r=await(await runnerFetch(user.setup,b.token,'/api/runner/poll',{})).json();
  console.log('LEASE',JSON.stringify({reclaimed:r.lease?.id===id}));
  assert.equal(r.lease,null,'active heartbeat must prevent lease reassignment');
});

test('raw job queue refuses job lacking approved binding', async () => {
  const u=await createUser('consent'); const {projectId}=await fixtureProject(u,'consent');
  const r=await handleWorkspaceRequest(u.setup,authed(u,'/api/workspace/projects/'+projectId+'/jobs',{method:'POST',body:{manifest:MANIFEST}}));
  console.log('UNBOUND',r.status); assert.notEqual(r.status,201);
});
test('viewer may not cancel a job', async () => {
  const u=await createUser('viewer'); const {projectId,workspaceId}=await fixtureProject(u,'viewer');
  const r=await queueApproved(u,projectId);
  const {id}=await r.json();
  await u.setup.db.updateTable('workspace_members').set({role:'viewer'}).where('workspace_id','=',workspaceId).execute();
  const cancel=await handleWorkspaceRequest(u.setup,authed(u,'/api/workspace/projects/'+projectId+'/jobs/'+id,{method:'DELETE'}));
  console.log('VIEWER_CANCEL',cancel.status);assert.equal(cancel.status,403);
});

test('heartbeat does not acquire another lease; expired attempt fails closed', async () => {
 const u=await createUser('fencing');const {projectId}=await fixtureProject(u,'fencing');
 const endpoint='/api/workspace/projects/'+projectId;
 const register=async()=>await(await handleWorkspaceRequest(u.setup,authed(u,endpoint+'/runners',{method:'POST',body:{}}))).json();
 const a=await register(),b=await register();
 const first=await(await queueApproved(u,projectId)).json();
 const second=await(await queueApproved(u,projectId)).json();
 const {lease}=await(await runnerFetch(u.setup,a.token,'/api/runner/poll',{})).json();
 assert.equal(lease.id,first.id);
 const heartbeat=await(await runnerFetch(u.setup,a.token,'/api/runner/poll',{progress:{jobId:lease.id,leaseId:lease.leaseId}})).json();
 assert.deepEqual(heartbeat,{lease:null,status:'running'});
 const rejected=await runnerFetch(u.setup,a.token,'/api/runner/jobs/'+lease.id+'/complete',{leaseId:'wrong-attempt',ok:true});
 assert.equal(rejected.status,404);
 await u.setup.db.updateTable('execution_jobs').set({leased_at:new Date(Date.now()-121000).toISOString(),heartbeat_at:new Date(Date.now()-121000).toISOString()}).where('id','=',first.id).execute();
 const next=await(await runnerFetch(u.setup,b.token,'/api/runner/poll',{})).json();
 assert.equal(next.lease.id,second.id);
 const failed=await u.setup.db.selectFrom('execution_jobs').select(['status','failure']).where('id','=',first.id).executeTakeFirstOrThrow();
 assert.equal(failed.status,'failed');assert.match(failed.failure??'',/ambiguous/);
});
test('approved binding does not authorize modified manifest or another project', async() => {
 const u=await createUser('manifest-tamper');const {projectId}=await fixtureProject(u,'manifest-tamper');
 const {digest}=await u.setup.db.selectFrom('source_snapshots').select('digest').where('project_id','=',projectId).executeTakeFirstOrThrow();
 const manifest={...MANIFEST,revisionDigest:digest};
 const approval=await handleWorkspaceRequest(u.setup,authed(u,'/api/workspace/projects/'+projectId+'/bindings',{method:'POST',body:{revisionDigest:digest,startupManifest:JSON.stringify(manifest.steps[0].argv),readinessCheck:'test',authorizedEndpoints:'loopback',collectorConfig:'test',consent:true,approvedManifest:manifest}}));
 assert.equal(approval.status,201);const {id:bindingId}=await approval.json();
 const send=async(man:unknown,pid:string)=>handleWorkspaceRequest(u.setup,authed(u,'/api/workspace/projects/'+pid+'/jobs',{method:'POST',body:{manifest:man,bindingId}}));
 assert.equal((await send({...manifest,scenario:'different'},projectId)).status,403);
 const other=await fixtureProject(u,'other');
 assert.equal((await send(manifest,other.projectId)).status,403);
 assert.equal((await send(manifest,projectId)).status,201);
});

test('completion stores only matching independently scoped HTTP observations', async()=>{
 const u=await createUser('http-collector');const {projectId}=await fixtureProject(u,'http-collector');
 const {digest}=await u.setup.db.selectFrom('source_snapshots').select('digest').where('project_id','=',projectId).executeTakeFirstOrThrow();
 const effectId='effect-demo'; const scope='two authorized HTTP attempts';
 const config={kind:'http-readback-v1',operation:'booking',correlationKey:'generated-correlation'};
 const manifest={revisionDigest:digest,scenario:'approved planner test',steps:[{argv:['node'],producesEvidence:[{collector:'http',authority:'response',scope,uri:JSON.stringify(config),effectId}]}],budgets:{totalTimeoutMs:5000,maxBufferBytes:4096}};
 const id='job-internal-http-test';
 await u.setup.db.insertInto('execution_jobs').values({id,project_id:projectId,runner_id:null,kind:'scenario',manifest:JSON.stringify(manifest),manifest_digest:'a'.repeat(64),status:'queued',requested_by:u.userId,requested_at:new Date().toISOString()}).execute();
 const registration=await(await handleWorkspaceRequest(u.setup,authed(u,'/api/workspace/projects/'+projectId+'/runners',{method:'POST',body:{}}))).json();
 const {lease}=await(await runnerFetch(u.setup,registration.token,'/api/runner/poll',{})).json();
 const attempts=[1,2].map(attempt=>({attempt,status:200,outcomeId:'same',operation:config.operation,correlationKey:config.correlationKey}));
 const attemptsMeta=[1,2].map(attempt=>({attempt,status:200,requestDigest:'a'.repeat(64),responseDigest:'b'.repeat(64)}));
 const record={collector:'http',scope,sourceIdentity:digest,runId:id,effectId,completeness:'partial',payload:{collectorProtocol:config.kind,correlationKey:config.correlationKey,operation:config.operation,attempts,attemptsMeta}};
 const completion=await(await runnerFetch(u.setup,registration.token,'/api/runner/jobs/'+id+'/complete',{leaseId:lease.leaseId,ok:true,evidence:[
   {...record,runId:'foreign'}, {...record,payload:{...record.payload,attempts:[attempts[0],attempts[0]]}},
   {...record,payload:{...record.payload,attemptsMeta:[attemptsMeta[0],{...attemptsMeta[1],requestDigest:'c'.repeat(64)}]}},
   {...record,payload:{...record.payload,correlationKey:'foreign'}}, record
 ]})).json();
 assert.equal(completion.evidenceStored,1);
});
