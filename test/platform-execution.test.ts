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

async function queueApproved(user: User, projectId: string, manifest: any): Promise<Response> {
  const snapshot = await user.setup.db.selectFrom('source_snapshots').select('digest').where('project_id','=',projectId).executeTakeFirstOrThrow();
  manifest = {...manifest, revisionDigest:snapshot.digest};
  const approval = await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/projects/'+projectId+'/bindings', { method:'POST', body:{
    revisionDigest:manifest.revisionDigest, startupManifest:JSON.stringify(manifest.steps[0].argv),
    readinessCheck:'test',authorizedEndpoints:'loopback fixture',collectorConfig:'test',
    runtimeBudgetMs:manifest.budgets.totalTimeoutMs, consent:true, approvedManifest:manifest
  }}));
  assert.equal(approval.status,201);
  const {id:bindingId}=await approval.json() as {id:string};
  return handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/projects/'+projectId+'/jobs',{method:'POST',body:{kind:'scenario',manifest,bindingId}}));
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

test('mapping lifecycle: create, confirm, reject and cross-user denial', async () => {
  const alice = await createUser('mapper');
  const bob = await createUser('outsider-mapper');
  const { projectId, snapshotId } = await fixtureProject(alice, 'mappings');
  const created = await handleWorkspaceRequest(alice.setup, authed(alice, `/api/workspace/projects/${projectId}/mappings`, {
    method: 'POST',
    body: {
      snapshotId, interactionId: 'cnd-1',
      userInteraction: 'Clicks "Book now"', httpRequest: 'POST /bookings',
      serverRoute: 'POST /bookings', effectSite: 'bookings INSERT', effectKind: 'ticket-created',
      provenance: 'inferred', sourceFile: 'server.js', sourceLine: 1
    }
  }));
  assert.equal(created.status, 201);
  const mapping = await created.json() as { id: string };
  for(const body of [{},{decision:'typo'},{decision:false}]){
    const missing=await handleWorkspaceRequest(alice.setup,authed(alice,`/api/workspace/projects/${projectId}/mappings/${mapping.id}`,{method:'POST',body}));
    assert.equal(missing.status,400);
    const obligation=await handleWorkspaceRequest(alice.setup,authed(alice,`/api/workspace/projects/${projectId}/obligations/any-id`,{method:'POST',body}));
    assert.equal(obligation.status,400);
  }
  assert.equal((await alice.setup.db.selectFrom('execution_mappings').select('state').where('id','=',mapping.id).executeTakeFirstOrThrow()).state,'draft');
  const confirmed = await handleWorkspaceRequest(alice.setup, authed(alice, `/api/workspace/projects/${projectId}/mappings/${mapping.id}`, { method: 'POST', body: { decision: 'confirmed' } }));
  assert.equal(confirmed.status, 200);
  assert.equal(((await confirmed.json()) as { state: string }).state, 'confirmed');
  // Cross-user review is a 404.
  const foreign = await handleWorkspaceRequest(bob.setup, authed(bob, `/api/workspace/projects/${projectId}/mappings/${mapping.id}`, { method: 'POST', body: { decision: 'confirmed' } }));
  assert.equal(foreign.status, 404);
  // Rejection path.
  const rejected = await handleWorkspaceRequest(alice.setup, authed(alice, `/api/workspace/projects/${projectId}/mappings/${mapping.id}`, { method: 'POST', body: { decision: 'rejected' } }));
  assert.equal(((await rejected.json()) as { state: string }).state, 'rejected');
});

test('importing a new snapshot stales confirmed mappings', async () => {
  const user = await createUser('staler');
  const { projectId } = await fixtureProject(user, 'stale');
  const first = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }))).json() as { snapshotId: string };
  const mapping = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/mappings`, {
    method: 'POST',
    body: { snapshotId: first.snapshotId, interactionId: 'cnd-1', userInteraction: 'Click', serverRoute: 'POST /bookings', provenance: 'static' }
  }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/mappings/${mapping.id}`, { method: 'POST', body: { decision: 'confirmed' } }));
  // Import a changed tree.
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\napp.post('/refunds', h);\n" }] }
  }));
  const mappings = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/mappings`))).json() as { mappings: { id: string; state: string }[] };
  assert.equal(mappings.mappings[0].state, 'stale', 'confirmed mapping must become stale after source change');
  for(const decision of ['confirmed','rejected']){
    const stale=await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${projectId}/mappings/${mapping.id}`,{method:'POST',body:{decision}}));
    assert.equal(stale.status,409);
  }
  // A fresh draft for the wrong snapshot cannot bypass invalidation either.
  const oldDraft=await (await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${projectId}/mappings`,{method:'POST',body:{snapshotId:first.snapshotId,interactionId:'old',userInteraction:'Click',provenance:'static'}}))).json() as {id:string};
  assert.equal((await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${projectId}/mappings/${oldDraft.id}`,{method:'POST',body:{decision:'confirmed'}}))).status,409);
});

test('runner registration, scoped polling, job lifecycle and evidence storage', async () => {
  const user = await createUser('runner-owner');
  const { projectId } = await fixtureProject(user, 'runner');
  const registration = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/runners`, { method: 'POST', body: { capabilities: ['node'] } }))).json() as { runnerId: string; token: string; expiresAt: string };
  assert.match(registration.token, /^atr_/);
  // The token is stored hashed: the raw value must not appear in the database.
  const rows = await user.setup.db.selectFrom('runner_registrations').selectAll().execute();
  assert.ok(!JSON.stringify(rows).includes(registration.token));
  assert.match(rows[0].credential_hash, /^[a-f0-9]{64}$/);

  // A job is queued with a manifest.
  const job = await (await queueApproved(user,projectId,MANIFEST)).json() as { id: string; manifestDigest: string };
  assert.match(job.manifestDigest, /^[a-f0-9]{64}$/);

  // The runner leases it through the data plane.
  const poll = await runnerFetch(user.setup, registration.token, '/api/runner/poll', {});
  const leased = await poll.json() as { lease: { id: string; leaseId: string; manifest: { scenario: string } } | null };
  assert.ok(leased.lease, 'runner receives the queued job');
  assert.equal(leased.lease.manifest.scenario, 'booking pickup');

  // A second runner for the same project must not double-lease.
  const second = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/runners`, { method: 'POST', body: {} }))).json() as { token: string };
  const secondPoll = await runnerFetch(user.setup, second.token, '/api/runner/poll', {});
  assert.equal(((await secondPoll.json()) as { lease: unknown }).lease, null, 'job is exclusively leased');

  // Heartbeat keeps the lease.
  const beat = await runnerFetch(user.setup, registration.token, '/api/runner/poll', { progress: { jobId: leased.lease.id, leaseId: leased.lease.leaseId } });
  assert.equal(((await beat.json()) as { lease: unknown }).lease, null, 'no new lease while one is held');

  // Completion stores the result and evidence.
  const completion = await runnerFetch(user.setup, registration.token, `/api/runner/jobs/${leased.lease.id}/complete`, {
    leaseId: leased.lease.leaseId,
    ok: true,
    result: { scenario: 'booking pickup', verified: 'step outputs recorded' },
    evidence: [
      { collector: 'sqlite', scope: 'bookings', payload: { rows: [{ id: 'b1', status: 'confirmed' }] } },
      { collector: 'otel', scope: 'spans', payload: { spans: [{ name: 'POST /bookings' }] } },
      { collector: 'unknown-collector', scope: 'x', payload: {} }
    ]
  });
  const stored = await completion.json() as { evidenceStored: number };
  assert.equal(stored.evidenceStored, 1, 'unknown and unbound primary collectors are refused');

  const jobState = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/jobs/${leased.lease.id}`))).json() as { status: string; result_digest: string | null };
  assert.equal(jobState.status, 'complete');
  assert.match(jobState.result_digest ?? '', /^[a-f0-9]{64}$/);

  const evidence = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/jobs/${leased.lease.id}/evidence`))).json() as { evidence: { id: string; authority: string; collector: string; withdrawn_at: string | null }[] };
  assert.equal(evidence.evidence.length, 1);
  assert.equal(evidence.evidence[0].authority, 'telemetry', 'spans are telemetry, never durable proof');

  // Withdrawal requires a reason and is recorded.
  const withdrawn = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/jobs/${leased.lease.id}/evidence`, {
    method: 'POST', body: { evidenceId: evidence.evidence[0].id, reason: 'collector scope exceeded the run window' }
  }))).json() as { withdrawn_at: string | null };
  assert.ok(withdrawn.withdrawn_at, 'withdrawal recorded with timestamp');
});

test('runner credentials are scoped: foreign projects, forgery and revocation', async () => {
  const owner = await createUser('runner-scope');
  const stranger = await createUser('runner-stranger');
  const { projectId } = await fixtureProject(owner, 'scope');
  const registration = await (await handleWorkspaceRequest(owner.setup, authed(owner, `/api/workspace/projects/${projectId}/runners`, { method: 'POST', body: {} }))).json() as { token: string };
  // Job queued in the stranger's project must not be visible to this runner.
  const strangerProject = await fixtureProject(stranger, 'other');
  await queueApproved(stranger,strangerProject.projectId,MANIFEST);
  const poll = await runnerFetch(owner.setup, registration.token, '/api/runner/poll', {});
  const leased = await poll.json() as { lease: { id: string } | null };
  assert.equal(leased.lease, null, 'runners only see their own project queue');
  // Forged tokens are rejected.
  const forged = await runnerFetch(owner.setup, 'atr_forged_token_value_0000000000000000', '/api/runner/poll', {});
  assert.equal(forged.status, 401);
  // Revocation stops a previously valid credential immediately.
  const secondRegistration = await (await handleWorkspaceRequest(owner.setup, authed(owner, `/api/workspace/projects/${projectId}/runners`, { method: 'POST', body: {} }))).json() as { runnerId: string; token: string };
  await handleWorkspaceRequest(owner.setup, authed(owner, `/api/workspace/projects/${projectId}/runners/${secondRegistration.runnerId}`, { method: 'DELETE' }));
  const revokedPoll = await runnerFetch(owner.setup, secondRegistration.token, '/api/runner/poll', {});
  assert.equal(revokedPoll.status, 403);
  // Jobs queued for the owner project are now unreachable until a new runner registers.
  await queueApproved(owner,projectId,MANIFEST);
  const afterRevocation = await runnerFetch(owner.setup, secondRegistration.token, '/api/runner/poll', {});
  assert.equal(afterRevocation.status, 403);
});

test('invalid manifests are rejected before queueing', async () => {
  const user = await createUser('manifest-guard');
  const { projectId } = await fixtureProject(user, 'manifest');
  for (const bad of [
    { kind: 'scenario', manifest: { scenario: 'x', steps: [{ argv: ['sh', '-c', 'rm -rf /'] }], revisionDigest: 'a'.repeat(64), budgets: {} } },
    { kind: 'scenario', manifest: { scenario: 'x', steps: [], revisionDigest: 'a'.repeat(64), budgets: {} } },
    { kind: 'scenario', manifest: { scenario: 'x', steps: [{ argv: ['node'] }], revisionDigest: 'short', budgets: {} } }
  ]) {
    const response = await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/jobs`, { method: 'POST', body: bad }));
    assert.ok(response.status >= 400, 'malformed manifest must be rejected: ' + JSON.stringify(bad).slice(0, 60));
  }
});

test('collector registry declares authority and limitations', async () => {
  const user = await createUser('collector-view');
  const { projectId } = await fixtureProject(user, 'collectors');
  const response = await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/collectors`));
  const registry = await response.json() as { collectors: { name: string; authority: string; limitations: string[] }[] };
  const names = registry.collectors.map(collector => collector.name).sort();
  assert.deepEqual(names, ['events', 'http', 'otel', 'postgres', 'sqlite']);
  const http = registry.collectors.find(collector => collector.name === 'http');
  assert.match(http?.limitations.join(' ') ?? '', /never proves durable persistence/i);
  const otel = registry.collectors.find(collector => collector.name === 'otel');
  assert.equal(otel?.authority, 'telemetry');
});

test('the real runner binary executes a leased manifest job end to end', { concurrency: false, timeout: 90000 }, async t => {
  const user = await createUser('e2e-runner');
  const { projectId } = await fixtureProject(user, 'e2e');
  const registration = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/runners`, { method: 'POST', body: { capabilities: ['node'] } }))).json() as { runnerId: string; token: string };
  const manifest = {
    revisionDigest: 'b'.repeat(64),
    scenario: 'echo scenario',
    steps: [{ argv: [process.execPath, '-e', 'process.stdout.write("runner-ran")'], timeoutMs: 20000 }],
    budgets: { totalTimeoutMs: 30000, maxBufferBytes: 65536 }
  };
  const job = await (await queueApproved(user,projectId,manifest)).json() as { id: string };

  // Start the runner with a control-plane bridge served from the test setup.
  const { createServer } = await import('node:http');
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const bodyText = Buffer.concat(chunks).toString('utf8');
      const proxied = new Request('http://localhost:4174' + url.pathname, {
        method: request.method, headers: { 'content-type': 'application/json', authorization: request.headers.authorization ?? '' },
        body: ['GET', 'HEAD'].includes(request.method ?? '') ? undefined : bodyText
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
  const child: ChildProcess = spawn(process.execPath, ['scripts/atc-runner.mjs'], {
    env: { ...process.env, ATC_CONTROL_PLANE: 'http://127.0.0.1:' + port, ATC_RUNNER_TOKEN: registration.token, ATC_RUNNER_POLL_MS: '300' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  t.after(() => { child.kill('SIGKILL'); server.close(); });
  let runnerOutput = '';
  child.stdout?.on('data', chunk => { runnerOutput += chunk.toString('utf8'); });
  child.stderr?.on('data', chunk => { runnerOutput += chunk.toString('utf8'); });
  // Wait for the job to complete.
  let status = '';
  for (let attempt = 0; attempt < 60 && status !== 'complete'; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 500));
    status = ((await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/jobs/${job.id}`))).json()) as { status: string }).status;
  }
  assert.equal(status, 'complete', 'runner must complete the leased job. Runner output: ' + runnerOutput.slice(-800));
  const evidence = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${projectId}/jobs/${job.id}/evidence`))).json() as { evidence: { collector: string }[] };
  void evidence;
});
