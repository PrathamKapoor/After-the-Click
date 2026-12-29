// Campaign · obligations, evaluation semantics, investigation engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, resolveSession, handleRunnerRequest } from '../src/platform/workspace-http.ts';
import { evaluateObligation, EVALUATOR_VERSION, type EvidenceRecordView } from '../src/platform/obligations.ts';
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

function record(id: string, authority: EvidenceRecordView['authority'], completeness: EvidenceRecordView['completeness'], payload: Record<string, unknown>, withdrawn = false): EvidenceRecordView {
  return { id, collector: authority === 'primary-record' ? 'sqlite' : authority === 'response' ? 'http' : 'otel', authority, completeness, scope: 'test', payloadDigest: '0'.repeat(64), withdrawn, payload, recordedAt: new Date().toISOString() };
}

const AT_MOST_ONCE = JSON.stringify({ effect: '/bookings', expectation: 'count_at_most_one' });

test('evaluator: durable rows, completeness and withdrawal drive four-valued verdicts', () => {
  // One durable row after both attempts → supported.
  const supported = evaluateObligation(AT_MOST_ONCE, [record('e1', 'primary-record', 'full', { table: 'bookings', rows: [{ id: 'b1' }] })], {});
  assert.equal(supported.verdict, 'supported');
  assert.equal(supported.evaluatorVersion, EVALUATOR_VERSION);
  // Two durable rows → contradicted regardless of completeness.
  const contradicted = evaluateObligation(AT_MOST_ONCE, [record('e1', 'primary-record', 'partial', { table: 'bookings', rows: [{ id: 'b1' }, { id: 'b2' }] })], {});
  assert.equal(contradicted.verdict, 'contradicted');
  // HTTP responses alone never prove durability.
  const responsesOnly = evaluateObligation(AT_MOT_ONCE_SAFE(), [record('h1', 'response', 'full', { attempts: [{ attempt: 1 }, { attempt: 2 }] })], {});
  assert.equal(responsesOnly.verdict, 'unresolved');
  assert.match(responsesOnly.reason, /Durable readback/);
  // Incomplete read with zero rows stays unresolved — absence is not proof.
  const incomplete = evaluateObligation(AT_MOST_ONCE, [record('e1', 'primary-record', 'partial', { table: 'bookings', rows: [] })], {});
  assert.equal(incomplete.verdict, 'unresolved');
  assert.match(incomplete.reason, /absence is not proof/i);
  // Withdrawn evidence removes itself from the verdict.
  const withdrawn = evaluateObligation(AT_MOST_ONCE, [record('e1', 'primary-record', 'full', { table: 'bookings', rows: [{ id: 'b1' }] }, true)], {});
  assert.equal(withdrawn.verdict, 'unresolved');
  // Exactly-once requires a complete read even when one row is seen.
  const exactlyOnce = evaluateObligation(JSON.stringify({ effect: 'bookings', expectation: 'count_exactly_one' }), [record('e1', 'primary-record', 'partial', { table: 'bookings', rows: [{ id: 'b1' }] })], {});
  assert.equal(exactlyOnce.verdict, 'unresolved');
  assert.match(exactlyOnce.reason, /lower bound/);
  // No evidence at all.
  const none = evaluateObligation(AT_MOST_ONCE, [], {});
  assert.equal(none.verdict, 'unresolved');
});

function AT_MOT_ONCE_SAFE(): string {
  return JSON.stringify({ effect: '/bookings', expectation: 'count_at_most_one' });
}

test('obligation proposals derive typed candidates from discovery with stable identities', async () => {
  const user = await createUser('obligation');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Obligations' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST',
    body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\ndb.prepare('INSERT INTO bookings (id) VALUES (?)').run('1');\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string };
  const proposals = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }))).json() as { created: number; obligations: { kind: string }[] };
  assert.ok(proposals.created >= 4, 'route mutations propose at-most-once, retry, guidance; durable effects propose duplicates');
  const kinds = new Set(proposals.obligations.map(obligation => obligation.kind));
  assert.ok(kinds.has('at_most_once'));
  assert.ok(kinds.has('idempotent_retry'));
  assert.ok(kinds.has('duplicate_resource'));
  // Re-proposing is idempotent per snapshot.
  const again = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }))).json() as { created: number };
  assert.equal(again.created, 0, 're-proposal must not duplicate obligations');
  // Review flow.
  const list = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string }[] };
  const approved = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${list.obligations[0].id}`, { method: 'POST', body: { decision: 'approved' } }))).json() as { review_state: string };
  assert.equal(approved.review_state, 'approved');
});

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

test('full investigation lifecycle: plan → real runner execution → evidence → verdict → finding → report', { concurrency: false, timeout: 120000 }, async t => {
  const user = await createUser('investigator');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Investigation E2E' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST',
    body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string; kind: string }[] };
  const target = obligations.obligations.find(obligation => obligation.kind === 'at_most_once');
  assert.ok(target, 'an at-most-once obligation exists');
  const approved = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${target.id}`, { method: 'POST', body: { decision: 'approved' } }))).json();

  // Start the investigation.
  const started = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs`, { method: 'POST', body: { obligationId: target.id, budgetCents: 500 } }))) .json() as { id: string; plan: { experiments: { name: string }[]; needsVerification: string[] } };
  assert.ok(started.plan.experiments.length >= 1);
  assert.ok(started.plan.needsVerification.length >= 1);

  // Step 1 queues the experiment.
  const first = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }))).json() as { status: string; jobId?: string };
  assert.equal(first.status, 'awaiting_runner');
  assert.ok(first.jobId);

  // Bridge the runner and let the real binary execute the probe fixture.
  const registration = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/runners`, { method: 'POST', body: { capabilities: ['node'] } }))).json() as { token: string };
  const bridge = await startRunnerBridge(user, registration.token);
  const child: ChildProcess = spawn(process.execPath, ['scripts/atc-runner.mjs'], {
    env: { ...process.env, ATC_CONTROL_PLANE: bridge.url, ATC_RUNNER_TOKEN: registration.token, ATC_RUNNER_POLL_MS: '300' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  t.after(() => { child.kill('SIGKILL'); bridge.server.close(); });
  let runnerOutput = '';
  child.stdout?.on('data', chunk => { runnerOutput += chunk.toString('utf8'); });
  child.stderr?.on('data', chunk => { runnerOutput += chunk.toString('utf8'); });

  // Advance until complete (poll loop with generous cap).
  let detail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as { status: string; verdict: string | null; steps: { kind: string }[]; findings: unknown[] };
  for (let attempt = 0; attempt < 80 && detail.status !== 'complete'; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 500));
    await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }));
    detail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as typeof detail;
  }
  assert.equal(detail.status, 'complete', 'investigation must complete; runner output: ' + runnerOutput.slice(-600));
  assert.equal(detail.verdict, 'supported', 'the probe target is idempotent: one durable row despite the lost response');
  assert.ok(detail.steps.some(step => step.kind === 'evaluation'), 'an evaluation step is recorded');
  assert.ok(detail.findings.length >= 1, 'a finding is recorded');

  // The report is exportable in machine and human form.
  const report = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/report`))).json() as { machine: { reportVersion: string; investigation: { verdict: string } }; human: string };
  assert.equal(report.machine.reportVersion, 'atc-report-1');
  assert.equal(report.machine.investigation.verdict, 'supported');
  assert.match(report.human, /# After the Click investigation report/);
  assert.match(report.human, /atc-eval-3/);
});

test('the engine detects a seeded duplicate mutant: real run contradicts the obligation', { concurrency: false, timeout: 120000 }, async t => {
  // This is a SEEDED MUTANT run (clearly labelled): the demonstration target
  // is executed with --behavior duplicate so every attempt inserts a row.
  // The apparatus must report contradicted from real evidence, proving it
  // detects violations rather than rubber-stamping safe outcomes.
  const user = await createUser('mutant-hunter');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Mutant detection' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string; kind: string }[] };
  const target = obligations.obligations.find(obligation => obligation.kind === 'at_most_once');
  // Queue a mutant-mode experiment directly through the job API (the same
  // manifest shape the engine builds, with the duplicate behaviour flag).
  const mutantManifest = {
    revisionDigest: 'c'.repeat(64),
    scenario: 'repetition-experiment',
    steps: [{
      argv: ['node', 'fixtures/retry-probe-target.mjs'.replace('fixtures/', new URL('file://' + process.cwd().replaceAll('\\', '/') + '/fixtures/').pathname.replace(/^\//, '')), '--behavior', 'duplicate'],
      timeoutMs: 60000,
      producesEvidence: [{ collector: 'sqlite', scope: 'durable readback after both attempts', authority: 'primary-record', uri: '' }]
    }],
    budgets: { totalTimeoutMs: 90000, maxBufferBytes: 4194304 }
  };
  const job = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/jobs`, { method: 'POST', body: { kind: 'comparison', manifest: mutantManifest } }))).json() as { id: string };
  const registration = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/runners`, { method: 'POST', body: {} }))).json() as { token: string };
  const bridge = await startRunnerBridge(user, registration.token);
  const child: ChildProcess = spawn(process.execPath, ['scripts/atc-runner.mjs'], {
    env: { ...process.env, ATC_CONTROL_PLANE: bridge.url, ATC_RUNNER_TOKEN: registration.token, ATC_RUNNER_POLL_MS: '300' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  t.after(() => { child.kill('SIGKILL'); bridge.server.close(); });
  let jobStatus = '';
  for (let attempt = 0; attempt < 60 && jobStatus !== 'complete'; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 500));
    jobStatus = ((await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/jobs/${job.id}`))).json()) as { status: string }).status;
  }
  assert.equal(jobStatus, 'complete');
  // Evaluate the collected evidence through atc-eval-3 against the obligation.
  const evidence = (await user.setup.db.selectFrom('evidence_records').where('job_id', '=', job.id).selectAll().execute()) as unknown as Array<Record<string, unknown>>;
  const views: EvidenceRecordView[] = evidence.map(record => ({
    id: String(record.id), collector: String(record.collector),
    authority: record.authority as EvidenceRecordView['authority'],
    completeness: record.completeness as EvidenceRecordView['completeness'],
    scope: String(record.scope), payloadDigest: String(record.payload_digest),
    withdrawn: record.withdrawn_at !== null,
    payload: JSON.parse(String(record.payload)) as Record<string, unknown>,
    recordedAt: String(record.recorded_at)
  }));
  const evaluation = evaluateObligation(JSON.stringify({ effect: '/bookings', expectation: 'count_at_most_one' }), views, {});
  assert.equal(evaluation.verdict, 'contradicted', 'the seeded duplicate must be caught from real evidence');
  assert.equal(evaluation.countedRows, 2);
});

test('cancellation stops an in-flight investigation and cancels its queued experiment', async () => {
  const user = await createUser('canceller');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Cancelled' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string }[] };
  const started = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs`, { method: 'POST', body: { obligationId: obligations.obligations[0].id } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }));
  const cancelled = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`, { method: 'DELETE' }))).json() as { status: string };
  assert.equal(cancelled.status, 'cancelled');
  const detail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as { status: string; conclusion: string | null };
  assert.equal(detail.status, 'cancelled');
  assert.match(detail.conclusion ?? '', /Cancelled/);
});

test('a failed experiment yields an explicit unresolved result, never a false safe claim', async () => {
  const user = await createUser('failure-case');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Failing' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string }[] };
  const started = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs`, { method: 'POST', body: { obligationId: obligations.obligations[0].id } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }));
  // Fail the experiment directly at the job level (runner reported failure).
  const detail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as { checkpoint: string | null };
  const jobId = (JSON.parse(detail.checkpoint ?? '{}') as { jobId?: string }).jobId;
  assert.ok(jobId);
  await user.setup.db.updateTable('execution_jobs').set({ status: 'failed', failure: 'target app exited with code 1' }).where('id', '=', jobId).execute();
  const outcome = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }))).json() as { status: string; verdict?: string };
  assert.equal(outcome.status, 'complete');
  assert.equal(outcome.verdict, 'unresolved', 'a failed experiment is unresolved, never implicitly safe');
});
