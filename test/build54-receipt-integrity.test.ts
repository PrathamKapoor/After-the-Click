import { createHash as collectorHash } from 'node:crypto';
import { readFileSync as collectorRead } from 'node:fs';
// Campaign · obligations, evaluation semantics, investigation engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, handleRunnerRequest } from '../src/platform/workspace-http.ts';
import type { AuthSetup } from '../src/platform/auth.ts';

const ORIGIN = 'http://localhost:4174';
const PASSWORD = 'Str0ngPass!x';

type Available = Extract<AuthSetup, { available: true }>;

async function createUser(tag: string): Promise<{ setup: Available; cookies: string }> {
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://campaign-test',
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
  return { setup, cookies };
}

function authed(user: { cookies: string }, path: string, init?: { method?: string; body?: unknown }): Request {
  return new Request(ORIGIN + path, {
    method: init?.method ?? 'GET',
    headers: { 'content-type': 'application/json', cookie: user.cookies },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body)
  });
}

async function startRunnerBridge(user: { setup: Available; cookies: string }, token: string): Promise<{ server: import('node:http').Server; url: string }> {
  const { createServer } = await import('node:http');
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const proxied = new Request('http://localhost:4174' + url.pathname, {
        method: request.method, headers: { 'content-type': 'application/json', authorization: request.headers.authorization ?? '' },
        body: ['GET', 'HEAD'].includes(request.method ?? '') ? undefined : Buffer.concat(chunks).toString('utf8')
      });
      const answer = await handleRunnerRequest(user.setup, proxied);
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(await answer.text());
    } catch (error) {
      response.writeHead(500);
      response.end(String(error instanceof Error ? error.message : error));
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { server, url: 'http://127.0.0.1:' + port };
}

async function runQueuedJob(user: {setup:Available;cookies:string}, projectId:string, jobId:string) {
  const registration = await (await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${projectId}/runners`,{method:'POST',body:{}}))).json() as {token:string};
  const bridge=await startRunnerBridge(user,registration.token);
  const processRunner=spawn(process.execPath,['scripts/atc-runner.mjs'],{env:{...process.env,ATC_CONTROL_PLANE:bridge.url,ATC_RUNNER_TOKEN:registration.token,ATC_RUNNER_POLL_MS:'100'},stdio:'ignore'});
  try {
    for(let n=0;n<100;n++) {
      const job=await user.setup.db.selectFrom('execution_jobs').where('id','=',jobId).select('status').executeTakeFirst();
      if(job?.status==='complete') return;
      if(job?.status==='failed') throw new Error('runner failed');
      await new Promise(r=>setTimeout(r,100));
    }
    throw new Error('runner did not complete');
  } finally { processRunner.kill('SIGKILL'); bridge.server.close(); }
}

/** Build 19: investigations bind to an approved execution binding for the
 *  exact revision. The helper creates and approves one whose startup manifest
 *  runs the bundled demonstration target — used only by tests exercising the
 *  labelled sample path. */
async function approveBinding(user: { setup: Available; cookies: string }, projectId: string, revisionDigest: string, behavior?: string): Promise<string> {
  const created = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/bindings`, {
    method: 'POST',
    body: {
      revisionDigest,
      repositoryRef: 'local/sample-target',
      runnerSelection: 'local',
      startupManifest: JSON.stringify(['node', 'fixtures/retry-probe-target.mjs', ...(behavior ? ['--behavior', behavior] : [])]),
      readinessCheck: 'process-exit-after-evidence',
      authorizedEndpoints: JSON.stringify(['POST /bookings', 'GET /bookings']),
      collectorConfig: JSON.stringify({version:1,scriptSha256:collectorHash('sha256').update(collectorRead('fixtures/retry-probe-target.mjs')).digest('hex'),sqlite:{file:'probe.db',table:'bookings',idColumn:'id',correlationColumn:'correlation_key',fresh:true}}),
      cleanupProcedure: 'remove the disposable work directory',
      runtimeBudgetMs: 90000,
      consent: true
    }
  }))).json() as { id: string };
  assert.ok(created.id, 'binding must be created');
  return created.id;
}

test('current receipt integrity fails closed consistently without rewriting historical findings', { concurrency: false, timeout: 120000 }, async t => {
  const user = await createUser('receipt-integrity');
  t.after(async()=>{await user.setup.db.destroy();});
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Receipt integrity' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', (req, res) => {\n  res.status(503).json({ error: 'Pickup service unavailable. Please try again.' });\n});\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string; digest: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string; kind: string }[] };
  await approveBinding(user, project.id, snapshot.digest);
  const reviewedId = obligations.obligations.find(o => o.kind === 'at_most_once')!.id;
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${reviewedId}`, {method:'POST',body:{decision:'approved'}}));
  const started = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs`, { method: 'POST', body: { obligationId: reviewedId } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }));
  const detail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as { checkpoint: string | null };
  const jobId = (JSON.parse(detail.checkpoint ?? '{}') as { jobId?: string }).jobId;
  assert.ok(jobId);
  await runQueuedJob(user,project.id,jobId);
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }));
  let runDetail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as { status: string; verdict: string | null; currentVerdict?: string; findings: { verdict: string }[] };
  assert.equal(runDetail.status, 'complete');
  const db=user.setup.db;
  const primary=await db.selectFrom('evidence_records').where('job_id','=',jobId).where('authority','=','primary-record').selectAll().executeTakeFirstOrThrow();
  const original=primary.payload;
  const job=await db.selectFrom('execution_jobs').where('id','=',jobId).select(['manifest','manifest_digest']).executeTakeFirstOrThrow();
  const projectPath=`/api/workspace/projects/${project.id}`;
  const runPath=`${projectPath}/investigation-runs/${started.id}`;
  const request=async(path:string,body?:unknown)=>{
    const response=await handleWorkspaceRequest(user.setup,authed(user,path,body===undefined?undefined:{method:'POST',body}));
    assert.equal(response.status,200, `expected success: ${path}`);
    return response.json();
  };
  // Use a positive control for every consumer; otherwise an always-unresolved
  // implementation could accidentally pass the tampering assertions.
  const check=async(current:string,status:string,registry:string,comparison:string|null)=>{
    const detail=await request(runPath);
    assert.equal(detail.verdict,'supported');
    assert.equal(detail.currentVerdict,current);
    assert.equal(detail.verdictStatus,status);
    const finding=detail.findings.find((x:Record<string,unknown>)=>x.verdict==='supported');
    assert.ok(finding,'recorded finding retained');
    const ref=JSON.parse(finding.evidence_refs);
    assert.equal(ref.version,2);
    assert.equal(ref.jobId,jobId);
    assert.equal(ref.manifestDigest,job.manifest_digest);
    assert.ok(ref.evaluation.usedEvidence.includes(primary.id));
    assert.ok(ref.receipts.some((x:Record<string,unknown>)=>x.id===primary.id && x.payload_digest===primary.payload_digest && x.source_identity===snapshot.digest && x.run_id===jobId));
    const list=await request(`${projectPath}/investigation-runs`);
    const listing=list.investigations.find((x:Record<string,unknown>)=>x.id===started.id);
    assert.equal(listing.verdict,'supported');assert.equal(listing.currentVerdict,current);
    assert.equal(listing.verdictStatus,status);
    const advance=await request(runPath+'/advance',{});
    assert.equal(advance.recordedVerdict,'supported');assert.equal(advance.verdict,current);
    assert.equal(advance.currentVerdict,current);assert.equal(advance.verdictStatus,status);
    const entries=await request(projectPath+'/guidance');
    const guidanceRows=entries.guidance.flatMap((x:{obligations:Record<string,unknown>[]})=>x.obligations).filter((x:Record<string,unknown>)=>x.id===reviewedId);
    assert.ok(guidanceRows.length,'actual wording linked to reviewed obligation');
    assert.ok(guidanceRows.every((x:Record<string,unknown>)=>x.verification===registry));
    const compared=await request(projectPath+'/comparison',{referenceSnapshotId:snapshot.id,candidateSnapshotId:snapshot.id});
    const row=compared.rows.find((x:Record<string,unknown>)=>x.obligationId===reviewedId);
    assert.ok(row);assert.equal(row.referenceState,comparison);assert.equal(row.candidateState,comparison);
    assert.equal(compared.compatible,false,'same revision is never a release verification');
    return detail;
  };
  await check('supported','current-recorded','verified','supported');
  // Identifiable local storage faults, not malicious actors: all use the
  // same authentic original finding and controlled synthetic receipt.
  const changed=JSON.stringify({...JSON.parse(original),rows:[]});
  assert.notEqual(changed,original);
  await db.updateTable('evidence_records').where('id','=',primary.id).set({payload:changed}).execute();
  await check('unresolved','historical-evidence-unverifiable','superseded',null);
  await db.updateTable('evidence_records').where('id','=',primary.id).set({payload_digest:collectorHash('sha256').update(changed).digest('hex')}).execute();
  await check('unresolved','historical-evidence-unverifiable','superseded',null);
  await db.updateTable('evidence_records').where('id','=',primary.id).set({payload:original,payload_digest:primary.payload_digest}).execute();
  await check('supported','current-recorded','verified','supported');
  await db.deleteFrom('evidence_records').where('id','=',primary.id).execute();
  await check('unresolved','historical-evidence-unverifiable','superseded',null);
  await db.insertInto('evidence_records').values(primary).execute();
  await check('supported','current-recorded','verified','supported');
  // A same-revision manifest change must not silently re-scope a historical
  // record, even when the stored self-digest is recomputed.
  const alteredManifest=JSON.stringify({...JSON.parse(job.manifest),scenario:'different-fault-schedule'});
  assert.notEqual(alteredManifest,job.manifest);
  await db.updateTable('execution_jobs').where('id','=',jobId).set({manifest:alteredManifest,manifest_digest:collectorHash('sha256').update(alteredManifest).digest('hex')}).execute();
  await check('unresolved','historical-evidence-unverifiable','superseded',null);
  await db.updateTable('execution_jobs').where('id','=',jobId).set(job).execute();
  await check('supported','current-recorded','verified','supported');
  // Finally withdraw using the supported public action rather than editing
  // storage. This should permanently mark the dependent historical finding.
  await request(`${projectPath}/jobs/${jobId}/evidence`,{evidenceId:primary.id,reason:'authorized synthetic withdrawal control'});
  await check('unresolved','historical-superseded','superseded',null);
  const findings=await db.selectFrom('findings').where('investigation_id','=',started.id).selectAll().execute();
  assert.ok(findings.every(finding=>finding.superseded_at!==null));
});
