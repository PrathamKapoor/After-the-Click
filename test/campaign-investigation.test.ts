import { createHash as collectorHash } from 'node:crypto';
import { readFileSync as collectorRead } from 'node:fs';
// Campaign · obligations, evaluation semantics, investigation engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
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

const BOUND_EFFECT = 'route:POST /bookings';
const boundCtx = { effectId: BOUND_EFFECT, correlationScope: 'test' };

function record(id: string, payload: Record<string, unknown>, opts?: { authority?: EvidenceRecordView['authority']; completeness?: EvidenceRecordView['completeness']; withdrawn?: boolean; effectId?: string }): EvidenceRecordView {
  const authority = opts?.authority ?? 'primary-record';
  return { id, collector: authority === 'primary-record' ? 'sqlite' : authority === 'response' ? 'http' : 'otel', authority, completeness: opts?.completeness ?? 'full', scope: 'test', payloadDigest: '0'.repeat(64), withdrawn: opts?.withdrawn ?? false, payload, recordedAt: new Date().toISOString(), effectId: opts?.effectId ?? BOUND_EFFECT };
}

const AT_MOST_ONCE = JSON.stringify({ effect: '/bookings', expectation: 'count_at_most_one' });

test('evaluator: bound evidence, completeness and withdrawal drive four-valued verdicts', () => {
  const predicate = JSON.stringify({ effect: '/bookings', expectation: 'count_at_most_one' });
  // One durable row after both attempts → supported.
  const supported = evaluateObligation(predicate, [record('e1', { table: 'bookings', rows: [{ id: 'b1' }] })], boundCtx);
  assert.equal(supported.verdict, 'supported');
  assert.equal(supported.evaluatorVersion, EVALUATOR_VERSION);
  // Two durable rows → contradicted regardless of completeness.
  const contradicted = evaluateObligation(predicate, [record('e1', { table: 'bookings', rows: [{ id: 'b1' }, { id: 'b2' }] }, { completeness: 'partial' })], boundCtx);
  assert.equal(contradicted.verdict, 'contradicted');
  // HTTP responses alone never prove durability.
  const responsesOnly = evaluateObligation(predicate, [record('h1', { attempts: [{ attempt: 1 }, { attempt: 2 }] }, { authority: 'response' })], boundCtx);
  assert.equal(responsesOnly.verdict, 'unresolved');
  assert.match(responsesOnly.reason, /Durable readback/);
  // Incomplete read with zero rows stays unresolved — absence is not proof.
  const incomplete = evaluateObligation(predicate, [record('e1', { table: 'bookings', rows: [] }, { completeness: 'partial' })], boundCtx);
  assert.equal(incomplete.verdict, 'unresolved');
  assert.match(incomplete.reason, /absence is not proof/i);
  // Withdrawn evidence removes itself from the verdict.
  const withdrawn = evaluateObligation(predicate, [record('e1', { table: 'bookings', rows: [{ id: 'b1' }] }, { withdrawn: true })], boundCtx);
  assert.equal(withdrawn.verdict, 'unresolved');
  // Exactly-once requires a complete read even when one row is seen.
  const exactlyOnce = evaluateObligation(JSON.stringify({ effect: 'bookings', expectation: 'count_exactly_one' }), [record('e1', { table: 'bookings', rows: [{ id: 'b1' }] }, { completeness: 'partial' })], boundCtx);
  assert.equal(exactlyOnce.verdict, 'unresolved');
  assert.match(exactlyOnce.reason, /lower bound|partial read/);
  // No evidence at all.
  const none = evaluateObligation(predicate, [], boundCtx);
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
  const projectPath='/api/workspace/projects/'+project.id;
  const send=(suffix:string,body:unknown)=>handleWorkspaceRequest(user.setup,authed(user,projectPath+suffix,{method:'POST',body}));
  const old=list.obligations[0].id;
  const planned=await(await send('/investigation-runs',{obligationId:old,budgetCents:200})).json() as {id:string};
  const changed=await send('/source',{files:[{path:'server.js',content:"app.post('/renamed',h);"}]});assert.equal(changed.status,201);
  const status=await(await handleWorkspaceRequest(user.setup,authed(user,projectPath+'/obligations'))).json() as {obligations:{id:string;review_state:string;recorded_review_state:string}[]};
  const prior=status.obligations.find(x=>x.id===old);assert.equal(prior?.review_state,'stale');assert.equal(prior?.recorded_review_state,'approved');
  assert.equal((await send('/obligations/'+old,{decision:'approved'})).status,409);
  assert.equal((await send('/investigation-runs',{obligationId:old,budgetCents:200})).status,409);
  const stop=await(await send('/investigation-runs/'+planned.id+'/advance',{})).json() as {verdict:string};
  assert.equal(stop.verdict,'unresolved');
  assert.equal((await user.setup.db.selectFrom('execution_jobs').where('project_id','=',project.id).select('id').execute()).length,0);
  // Restoring original source bytes makes a new intake, not renewed permission.
  await send('/source',{files:[{path:'server.js',content:"app.post('/bookings', h);\ndb.prepare('INSERT INTO bookings (id) VALUES (?)').run('1');\n"}]});
  assert.equal((await send('/obligations/'+old,{decision:'approved'})).status,409);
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

test('full investigation lifecycle: plan → real runner execution → evidence → verdict → finding → report', { concurrency: false, timeout: 120000 }, async t => {
  const user = await createUser('investigator');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Investigation E2E' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST',
    body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string; digest: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string; kind: string }[] };
  const target = obligations.obligations.find(obligation => obligation.kind === 'at_most_once');
  assert.ok(target, 'an at-most-once obligation exists');
  const approved = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${target.id}`, { method: 'POST', body: { decision: 'approved' } }))).json();

  // Build 19: approve an execution binding for the exact revision before
  // investigating. The binding's startup manifest runs the labelled sample
  // target; the investigation must refuse to run without it.
  await approveBinding(user, project.id, snapshot.digest);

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
  assert.ok(report.human.includes(EVALUATOR_VERSION));
  assert.ok(!report.human.includes('[object Object]'));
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
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string; digest: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string; kind: string }[] };
  const target = obligations.obligations.find(obligation => obligation.kind === 'at_most_once');
  assert.ok(target);
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${target.id}`, {method:'POST',body:{decision:'approved'}}));
  await approveBinding(user,project.id,snapshot.digest,'duplicate');
  const started = await (await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${project.id}/investigation-runs`,{method:'POST',body:{obligationId:target.id}}))).json() as {id:string};
  const jobOutcome = await (await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`,{method:'POST'}))).json() as {jobId:string};
  const job = {id:jobOutcome.jobId};
  assert.ok(job.id);
  const mutantEffectId = (await user.setup.db.selectFrom('obligations').where('id','=',target.id).select('effect_id').executeTakeFirst())?.effect_id ?? undefined;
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
  // Evaluate the collected evidence through atc-eval-4 against the obligation.
  const evidence = (await user.setup.db.selectFrom('evidence_records').where('job_id', '=', job.id).selectAll().execute()) as unknown as Array<Record<string, unknown>>;
  const views: EvidenceRecordView[] = evidence.map(record => ({
    id: String(record.id), collector: String(record.collector),
    authority: record.authority as EvidenceRecordView['authority'],
    completeness: record.completeness as EvidenceRecordView['completeness'],
    scope: record.run_id ? String(record.run_id) : String(record.scope), payloadDigest: String(record.payload_digest),
    withdrawn: record.withdrawn_at !== null,
    payload: JSON.parse(String(record.payload)) as Record<string, unknown>,
    recordedAt: String(record.recorded_at),
    effectId: record.effect_id === null || record.effect_id === undefined ? undefined : String(record.effect_id)
  }));
  const evaluation = evaluateObligation(JSON.stringify({ effect: '/bookings', expectation: 'count_at_most_one' }), views, { effectId: mutantEffectId, correlationScope: String(evidence[0]?.run_id ?? job.id) });
  const storedJob = await user.setup.db.selectFrom('execution_jobs').where('id', '=', job.id).select(['manifest']).executeTakeFirst();
  assert.equal(evaluation.verdict, 'contradicted', 'the seeded duplicate must be caught from real evidence');
  assert.equal(evaluation.countedRows, 2);
});

test('evidence withdrawal invalidates dependent findings (Build 18F)', { concurrency: false }, async () => {
  const user = await createUser('withdrawal-invalidator');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Withdrawal' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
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
  // Withdraw the supporting evidence; the finding must be superseded.
  const evidence = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/jobs/${jobId}/evidence`))).json() as { evidence: { id: string; authority?:string }[] };
  assert.ok(evidence.evidence.length >= 1);
  const unrelated=evidence.evidence.find(e=>e.authority==='telemetry');
  assert.ok(unrelated);
  await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${project.id}/jobs/${jobId}/evidence`,{method:'POST',body:{evidenceId:unrelated.id,reason:'irrelevant child telemetry withdrawn'}}));
  const unaffected=await user.setup.db.selectFrom('findings').where('investigation_id','=',started.id).select('superseded_at').execute();
  assert.ok(unaffected.every(f=>f.superseded_at===null),'unused telemetry withdrawal retains valid unaffected conclusion');
  const unrelatedDetail=await (await handleWorkspaceRequest(user.setup,authed(user,`/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as {currentVerdict:string};
  assert.equal(unrelatedDetail.currentVerdict,'supported');
  const withdrawn = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/jobs/${jobId}/evidence`, {
    method: 'POST', body: { evidenceId: (evidence.evidence.find(e=>e.authority==='primary-record') ?? evidence.evidence[0]).id, reason: 'collector window exceeded the run' }
  }))).json() as { withdrawn_at: string | null };
  assert.ok(withdrawn.withdrawn_at);
  runDetail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as typeof runDetail;
  assert.ok(runDetail.findings.length >= 1, 'a finding was recorded before withdrawal');
  assert.equal(runDetail.verdict,'supported','historical recorded verdict retained');
  assert.equal(runDetail.currentVerdict,'unresolved','dependent withdrawal invalidates current verdict');
  const findings = await user.setup.db.selectFrom('findings').where('investigation_id', '=', started.id).selectAll().execute();
  assert.ok(findings.every(finding => finding.superseded_at !== null), 'dependent findings must be marked superseded after withdrawal');
});

test('investigations without an execution binding stop with an explicit diagnostic (Build 19)', { concurrency: false }, async () => {
  const user = await createUser('binding-guard');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Unbound' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string }[] };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${obligations.obligations[0].id}`, {method:'POST',body:{decision:'approved'}}));
  const started = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs`, { method: 'POST', body: { obligationId: obligations.obligations[0].id } }))).json() as { id: string };
  const outcome = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }))).json() as { status: string; message: string };
  assert.equal(outcome.status, 'complete');
  assert.match(outcome.message, /execution binding/i, 'the engine must explain the missing binding instead of substituting a sample');
  const detail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as { conclusion: string | null; verdict: string | null };
  assert.match(detail.conclusion ?? '', /execution binding/i);
  assert.equal(detail.verdict, 'unresolved');
});

test('concurrent advance calls create exactly one experiment job (Build 24B)', { concurrency: false }, async () => {
  const user = await createUser('race');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, {     method: 'POST', body: { name: 'Race' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string; digest: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  await approveBinding(user, project.id, snapshot.digest);
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string }[] };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${obligations.obligations[0].id}`, {method:'POST',body:{decision:'approved'}}));
  const started = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs`, { method: 'POST', body: { obligationId: obligations.obligations[0].id } }))).json() as { id: string };
  // Five concurrent advance calls race the same step.
  const outcomes = await Promise.all(Array.from({ length: 5 }, () =>
    handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }))
      .then(r => r.json())));
  const jobs = await user.setup.db.selectFrom('execution_jobs').where('project_id', '=', project.id).selectAll().execute();
  assert.equal(jobs.length, 1, 'exactly one experiment job must be queued under concurrency');
  const investigation = await user.setup.db.selectFrom('investigations_ext').where('id', '=', started.id).select(['spent_steps']).executeTakeFirst();
  assert.equal(investigation?.spent_steps, 1, 'exactly one step consumed by the race');
  const queued = outcomes.filter((o: { jobId?: string }) => o.jobId !== undefined);
  assert.ok(queued.length >= 1, 'at least one caller reports the queued job');
});

test('polling an awaiting investigation is free and never consumes steps (Build 24C)', { concurrency: false, timeout: 60000 }, async () => {
  const user = await createUser('free-poll');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'FreePoll' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
  }));
  const snapshot = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { id: string; digest: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`, { method: 'POST', body: { snapshotId: snapshot.id } }));
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string; kind: string }[] };
  await approveBinding(user, project.id, snapshot.digest);
  const reviewedId = obligations.obligations.find(o => o.kind === 'at_most_once')!.id;
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${reviewedId}`, {method:'POST',body:{decision:'approved'}}));
  const started = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs`, { method: 'POST', body: { obligationId: reviewedId } }))).json() as { id: string };
  const first = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }))).json() as { status: string };
  assert.equal(first.status, 'awaiting_runner');
  // Poll ten times while the job stays queued: no step is consumed.
  for (let i = 0; i < 10; i++) {
    await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }));
  }
  const detail = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`))).json() as { spent_steps: number; status: string };
  assert.equal(detail.spent_steps, 1, 'ten polls must not consume additional steps');
  assert.equal(detail.status, 'awaiting_runner');
  // A slow but successful experiment still completes: complete the job now
  // and advance — the engine reaches a verdict instead of being cancelled.
  const detail2 = detail;
  const checkpoint = JSON.parse((detail2 as unknown as { checkpoint: string }).checkpoint ?? '{}') as { jobId?: string };
  const jobId = checkpoint.jobId;
  assert.ok(jobId);
  await runQueuedJob(user,project.id,jobId);
  const final = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}/advance`, { method: 'POST' }))).json() as { status: string; verdict?: string };
  assert.equal(final.status, 'complete');
  assert.equal(final.verdict, 'supported', 'a slow but successful experiment completes without being cancelled by polling');
});

test('late completion after cancellation is refused (Build 24B)', { concurrency: false }, async () => {
  const user = await createUser('late-completion');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, {     method: 'POST', body: { name: 'LateCompletion' } }))).json() as { id: string };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\n" }] }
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
  const runnerToken = ((await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/runners`, { method: 'POST', body: {} }))).json() as { token: string }).token);
  // The runner leases the queued experiment first (ownership is required for
  // completion); the investigation is then cancelled, and the late completion
  // must be refused even by the lease owner.
  const lease = await handleRunnerRequest(user.setup, new Request(ORIGIN + '/api/runner/poll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + runnerToken }, body: '{}' }));
  assert.equal(lease.status, 200);
  const leaseId = ((await lease.json()) as {lease:{leaseId?:string}}).lease.leaseId;
  assert.ok(leaseId);
  // Cancel the investigation (which cancels its queued job), then attempt a
  // late runner completion.
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigation-runs/${started.id}`, { method: 'DELETE' }));
  const late = await handleRunnerRequest(user.setup, new Request(ORIGIN + `/api/runner/jobs/${jobId}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + runnerToken },
    body: JSON.stringify({ leaseId, ok: true, result: { late: true }, evidence: [{ collector: 'sqlite', scope: 'bookings', effectId: 'route:POST /bookings', payload: { table: 'bookings', rows: [{ id: 'b1' }] } }] })
  }));
  assert.equal(late.status, 200);
  const body = await late.json() as { accepted: boolean };
  assert.equal(body.accepted, false, 'late completion after cancellation must not be accepted');
  const job = await user.setup.db.selectFrom('execution_jobs').where('id', '=', jobId).select(['status']).executeTakeFirst();
  assert.equal(job?.status, 'cancelled', 'the job stays cancelled');
  const findings = await user.setup.db.selectFrom('findings').where('investigation_id', '=', started.id).selectAll().execute();
  assert.equal(findings.length, 0, 'a cancelled investigation records no finding from late evidence');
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
  await approveBinding(user, project.id, (await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { digest: string }).digest);
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string }[] };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${obligations.obligations[0].id}`, {method:'POST',body:{decision:'approved'}}));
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
  await approveBinding(user, project.id, (await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/source`))).json() as { digest: string }).digest);
  const obligations = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations`))).json() as { obligations: { id: string }[] };
  await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/obligations/${obligations.obligations[0].id}`, {method:'POST',body:{decision:'approved'}}));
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

test('concurrent terminal finish and cancellation/queue transitions retain one winner', async () => {
  const user=await createUser('terminal-race');
  const api=async (path:string,method='GET',body?:unknown)=>{
    const result=await handleWorkspaceRequest(user.setup,authed(user,path,{method,body}));
    return {status:result.status,data:await result.json() as any};
  };
  const overview=await api('/api/workspace/overview');
  const project=(await api(`/api/workspace/workspaces/${overview.data.workspaces[0].id}/projects`,'POST',{name:'Terminal race'})).data;
  const base=`/api/workspace/projects/${project.id}`;
  await api(base+'/source','POST',{origin:'upload',files:[{path:'server.js',content:"app.post('/bookings', h);"}]});
  const snapshot=(await api(base+'/source')).data;
  await api(base+'/obligations','POST',{snapshotId:snapshot.id});
  const obligation=(await api(base+'/obligations')).data.obligations[0];
  await api(base+'/obligations/'+obligation.id,'POST',{decision:'approved'});
  await approveBinding(user,project.id,snapshot.digest);
  const start=async()=> (await api(base+'/investigation-runs','POST',{obligationId:obligation.id})).data.id as string;
  const expired=await start();
  await user.setup.db.updateTable('investigations_ext').set({created_at:new Date(0).toISOString()}).where('id','=',expired).execute();
  await Promise.all(Array.from({length:6},()=>api(base+'/investigation-runs/'+expired+'/advance','POST')));
  const stops=await user.setup.db.selectFrom('investigation_steps').where('investigation_id','=',expired).where('kind','=','stop').selectAll().execute();
  assert.equal(stops.length,1,'only winning terminal transition records stop');
  assert.equal((await api(base+'/investigation-runs/'+expired)).data.status,'complete');
  const terminalCancel=await api(base+'/investigation-runs/'+expired,'DELETE');
  assert.equal(terminalCancel.status,400,'terminal completion cannot be overwritten');
  for(let i=0;i<4;i++){
    const id=await start();
    await Promise.all([api(base+'/investigation-runs/'+id+'/advance','POST'),api(base+'/investigation-runs/'+id,'DELETE')]);
    const run=(await api(base+'/investigation-runs/'+id)).data;
    assert.equal(run.status,'cancelled','advance cannot revive cancelled investigation');
    const jobs=await user.setup.db.selectFrom('execution_jobs').where('project_id','=',project.id).select(['status']).execute();
    assert.ok(jobs.every(job=>job.status==='cancelled'),'no queued orphan after cancelled publication');
  }
});
