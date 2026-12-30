#!/usr/bin/env node
import { createHash as collectorHash } from 'node:crypto';
import { readFileSync as collectorRead } from 'node:fs';
// Build 36 · independent HTTP + SQLite regression driver (synthetic target).
//
// Runs the complete product workflow in-process on this machine WITHOUT any
// hosted authentication (Google sign-in is deferred and is not required for
// the local demonstration session):
//   sign-up (local isolated account) → project → source import → discovery
//   → obligations → review → investigation plan → local runner execution
//   → evidence collection → verdict → findings → reproducible report.
// This is a LOCAL, isolated demonstration session on an ephemeral SQLite
// database; it exposes nothing to the network beyond loopback and changes no
// hosted state.
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, handleRunnerRequest } from '../src/platform/workspace-http.ts';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const ORIGIN = 'http://localhost:4174';
const started = Date.now();
const variant=process.argv[2]??'safe';
const scenario=process.argv[3]??'sequential-retry';
assert.ok(['normal-success','sequential-retry','double-click','concurrent-retries','response-loss','precommit-failure'].includes(scenario));
assert.ok(['safe','duplicate'].includes(variant),'choose safe or duplicate');
const targetDirectory=mkdtempSync(join(tmpdir(),'atc-direct-http-e2e-'));
const targetDbPath=join(targetDirectory,'target.sqlite');
const targetDb=new DatabaseSync(targetDbPath);
targetDb.exec('CREATE TABLE bookings(id TEXT PRIMARY KEY,correlation_key TEXT NOT NULL)');
const targetServer=createServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/bookings'){res.writeHead(404);res.end();return;}
  const chunks=[];for await(const ch of req)chunks.push(ch);
  const key=JSON.parse(Buffer.concat(chunks).toString('utf8')).request_id;
  if(req.headers['x-atc-test-fault']==='precommit-reject'){res.writeHead(503,{'content-type':'application/json'});res.end('{"injected":true}');return;}
  let row=variant==='duplicate'?undefined:targetDb.prepare('SELECT id FROM bookings WHERE correlation_key=?').get(key);
  if(!row){row={id:randomUUID()};targetDb.prepare('INSERT INTO bookings VALUES (?,?)').run(row.id,key);}
  if(['double-click','concurrent-retries'].includes(scenario))await new Promise(r=>setTimeout(r,25));
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(row));
});
await new Promise(r=>targetServer.listen(0,'127.0.0.1',r));
const targetUrl='http://127.0.0.1:'+targetServer.address().port;
process.on('exit',()=>{targetServer.close();targetDb.close();});

const setup = createAuthSetup({
  environment: {
    databaseUrl: 'sqlite-memory://local-demo',
    googleClientId: 'local-demo-client',
    googleClientSecret: 'local-demo-secret',
    authSecret: 'local-demo-secret',
    allowTestPasswordAuth: true,
    rateLimitEnabled: false,
    publicOrigin: ORIGIN
  },
  databaseConfig: { sqliteFile: ':memory:' }
});
await initializeAuthStorage(setup);

const signUp = await setup.auth.handler(new Request(ORIGIN + '/api/auth/sign-up/email', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN },
  body: JSON.stringify({ email: 'demo-' + Date.now() + '@local.demo', password: 'Str0ngPass!x', name: 'Local demo' })
}));
const cookies = signUp.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
const req = (p, m = 'GET', b) => new Request(ORIGIN + p, { method: m, headers: { 'content-type': 'application/json', cookie: cookies }, body: b === undefined ? undefined : JSON.stringify(b) });
const api = async (p, m, b) => {
  const r = await handleWorkspaceRequest(setup, req(p, m, b));
  const j = await r.json();
  if (r.status >= 400) throw new Error(p + ' → ' + r.status + ' ' + JSON.stringify(j));
  return j;
};

console.log('1. local isolated session created (no hosted auth)');
const ov = await api('/api/workspace/overview');
const ws = ov.workspaces[0].id;
const project = await api(`/api/workspace/workspaces/${ws}/projects`, 'POST', { name: 'Local demo · retry probe' });
console.log('2. project created:', project.id.slice(0, 14) + '…');
const snapshot = await api(`/api/workspace/projects/${project.id}/source`, 'POST', {
  origin: 'upload',
  files: [{ path: 'server.js', content: "app.post('/bookings', h);\ndb.prepare('INSERT INTO bookings (id) VALUES (?)').run('1');\n" }]
});
console.log('3. source imported; discovery found', snapshot.candidates.length, 'candidates');
await api(`/api/workspace/projects/${project.id}/obligations`, 'POST', { snapshotId: snapshot.snapshotId ?? snapshot.id });
const obligations = await api(`/api/workspace/projects/${project.id}/obligations`);
const target = obligations.obligations.find(o => o.kind === 'at_most_once');
await api(`/api/workspace/projects/${project.id}/obligations/${target.id}`, 'POST', { decision: 'approved' });
console.log('4. obligation reviewed and approved:', target.title);
console.log('5a. execution binding created and approved for this exact revision (Build 19)');
await api(`/api/workspace/projects/${project.id}/bindings`, 'POST', {
  revisionDigest: snapshot.digest,
  repositoryRef: 'local/sample-target',
  runnerSelection: 'local',
  startupManifest: JSON.stringify(['node', 'fixtures/retry-probe-target.mjs']),
  readinessCheck: 'process-exit-after-evidence',
  authorizedEndpoints: JSON.stringify(['POST /bookings', 'GET /bookings']),
  collectorConfig: JSON.stringify({version:1,scriptSha256:collectorHash('sha256').update(collectorRead('fixtures/retry-probe-target.mjs')).digest('hex'),sqlite:{file:targetDbPath,table:'bookings',idColumn:'id',correlationColumn:'correlation_key'},http:{baseUrl:targetUrl,endpoint:'/bookings',correlationField:'request_id',outcomeIdField:'id',body:{},timeoutMs:3000,scenario,...(scenario==='response-loss'?{faultAdapter:'runner-withhold-after-commit-v1'}:scenario==='precommit-failure'?{faultAdapter:'fixture-precommit-reject-v1'}:{})}}),
  runtimeBudgetMs: 90000,
  consent: true
});
const run = await api(`/api/workspace/projects/${project.id}/investigation-runs`, 'POST', { obligationId: target.id, budgetCents: 200 });
console.log('5b. investigation planned:', run.id.slice(0, 14) + '…');
console.log('   known:', run.plan.known.length, 'items; needsVerification:', run.plan.needsVerification.length, 'items');
await api(`/api/workspace/projects/${project.id}/investigation-runs/${run.id}/advance`, 'POST');
console.log('6. repetition experiment queued; starting the local runner…');

const reg = await api(`/api/workspace/projects/${project.id}/runners`, 'POST', {});
const server = createServer(async (rq, rs) => {
  const url = new URL(rq.url ?? '/', 'http://127.0.0.1');
  const chunks = [];
  for await (const ch of rq) chunks.push(ch);
  const answer = await handleRunnerRequest(setup, new Request(ORIGIN + url.pathname, { method: rq.method, headers: { 'content-type': 'application/json', authorization: rq.headers.authorization ?? '' }, body: ['GET', 'HEAD'].includes(rq.method) ? undefined : Buffer.concat(chunks).toString('utf8') }));
  rs.writeHead(answer.status, { 'content-type': 'application/json' });
  rs.end(await answer.text());
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const child = spawn(process.execPath, ['scripts/atc-runner.mjs'], {
  env: { ...process.env, ATC_CONTROL_PLANE: 'http://127.0.0.1:' + port, ATC_RUNNER_TOKEN: reg.token, ATC_RUNNER_POLL_MS: '200' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
});
child.stdout.on('data', () => { /* quiet */ });
child.stderr.on('data', c => console.error('runner:', String(c).slice(0, 200)));

let detail;
for (let i = 0; i < 60; i++) {
  await new Promise(r => setTimeout(r, 600));
  await api(`/api/workspace/projects/${project.id}/investigation-runs/${run.id}/advance`, 'POST').catch(() => null);
  detail = await api(`/api/workspace/projects/${project.id}/investigation-runs/${run.id}`);
  if (detail.status === 'complete') break;
}
child.kill('SIGKILL');
server.close();
console.log('7. investigation complete — verdict:', detail.verdict);
console.log('   conclusion:', detail.conclusion);
for (const step of detail.steps) console.log('   timeline', step.seq + 1, step.kind);
for (const finding of detail.findings) console.log('8. finding:', finding.title, '(' + finding.severity + ')');
const report = await api(`/api/workspace/projects/${project.id}/investigation-runs/${run.id}/report`);
const outDir = mkdtempSync(join(tmpdir(), 'atc-demo-report-'));
writeFileSync(join(outDir, 'investigation-report.json'), JSON.stringify(report.machine, null, 2));
writeFileSync(join(outDir, 'investigation-report.md'), report.human);
console.log('9. reproducible report exported to', outDir);
console.log('done in', ((Date.now() - started) / 1000).toFixed(1) + 's — all steps through generic platform APIs, no hosted auth');
const physicalCount=targetDb.prepare('SELECT count(*) AS n FROM bookings').get().n;
console.log('Independent physical SQLite count:', physicalCount);
const expectedCount=variant==='duplicate'&&!['normal-success','precommit-failure'].includes(scenario)?(scenario==='concurrent-retries'?3:2):1;
assert.equal(physicalCount,expectedCount);
assert.equal(detail.verdict,expectedCount>1?'contradicted':'supported');
assert.ok(detail.steps.some(step=>step.kind==='plan'&&String(step.detail).includes(scenario)),'expected recorded constrained planner selection');
targetServer.close();
const job=await setup.db.selectFrom('execution_jobs').where('project_id','=',project.id).select(['id','manifest']).executeTakeFirstOrThrow();
const records=await setup.db.selectFrom('evidence_records').where('job_id','=',job.id).select(['collector','payload']).execute();
const http=JSON.parse(records.find(r=>r.collector==='http')?.payload??'{}');
assert.equal(http.scenario,scenario);
assert.equal(http.attempts.length,scenario==='normal-success'?1:scenario==='concurrent-retries'?3:2);
if(['response-loss','precommit-failure'].includes(scenario))assert.equal(http.boundary.collectors[0].rows,scenario==='response-loss'?1:0);
if(['double-click','concurrent-retries'].includes(scenario))assert.equal(http.dispatchOverlap,true);
console.log('Observed scenario evidence',JSON.stringify({scenario,attempts:http.attempts.length,overlap:http.dispatchOverlap,boundary:http.boundary??null,failureMechanism:http.failureMechanism}));
