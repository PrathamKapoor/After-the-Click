import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createApp } from '../src/server.ts';

const cookedSnapshot = process.env.COOKED_SOURCE_DIR ?? '.local/cooked-clean';
const hasSnapshot = existsSync(join(cookedSnapshot,'src/app/api/pickup/route.ts'));
const retryScenario = 'saved-response-lost';
const authentic = 'authentic-9016008';
const mutant = 'seeded-mutant';

async function client(url: string, account = 'engineer') {
  const headers = { 'content-type': 'application/json', cookie: '' };
  const call = (path: string, data?: object) => fetch(url + path, {
    method: data ? 'POST' : 'GET', headers, body: data ? JSON.stringify(data) : undefined
  });
  const login = await call('/sessions', { account });
  assert.equal(login.status, 200);
  headers.cookie = login.headers.get('set-cookie')!.split(';')[0];
  return call;
}

type Client = Awaited<ReturnType<typeof client>>;
async function candidateFor(call: Client) {
  const scan = await call('/source-analysis', { project: 'cooked' });
  assert.equal(scan.status, 200);
  const report = await scan.json() as { guidance: { id: string; revision: string; text: string; trigger: string;
    source: { file: string; digest: string; startOffset: number; endOffset: number } }[] };
  const candidate = report.guidance.find(entry => entry.text === 'Pickup service unavailable. Please try again.');
  assert.ok(candidate);
  assert.equal(candidate.source.file, 'src/app/api/pickup/route.ts');
  assert.match(candidate.source.digest, /^[0-9a-f]{64}$/);
  const source = readFileSync(join(cookedSnapshot, candidate.source.file), 'utf8');
  assert.equal(source.slice(candidate.source.startOffset, candidate.source.endOffset), JSON.stringify(candidate.text));
  assert.equal(candidate.trigger, 'Static error call with status 503');
  return candidate;
}

const mapping = (value: number, semanticVersion: string) => [{
  id: 'ticket-deduplication', semanticVersion, effect: 'ticket', predicate: 'lte', value, unit: 'tickets',
  evidenceRequirements: ['cooked-sqlite-v1']
}];

test('Cooked comparison requires a current owner-scoped scenario review', { skip: !hasSnapshot }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-binding-'));
  const app = createApp(dir);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const url = await app.listen();
  const call = await client(url);
  const candidate = await candidateFor(call);
  const selection = { confirmed: true, baseline: authentic, candidate: mutant };
  assert.equal((await call('/cooked/reviews', selection)).status, 409);
  const guide = { project: 'cooked', candidate, decision: 'confirm', interpretation: 'Check at most one ticket after a lost response.' };
  const staticOnly = await call('/guidance-reviews', guide);
  assert.equal(staticOnly.status, 201);
  assert.equal((await call('/cooked/reviews', { ...selection, guidanceReviewId: (await staticOnly.json()).id })).status, 409);
  const approved = await call('/guidance-reviews', { ...guide, scenario: retryScenario, obligations: mapping(1, '1') });
  assert.equal(approved.status, 201);
  const guidanceReviewId = (await approved.json()).id;
  assert.equal((await call('/cooked/reviews', { ...selection, guidanceReviewId })).status, 201);
  const reviewer = await client(url, 'reviewer');
  assert.equal((await reviewer('/cooked/reviews', { ...selection, guidanceReviewId })).status, 409);
  assert.equal((await call('/guidance-reviews', { ...guide, decision: 'defer' })).status, 201);
  assert.equal((await call('/cooked/reviews', { ...selection, guidanceReviewId })).status, 409);
  const renewed = await call('/guidance-reviews', { ...guide, scenario: retryScenario, obligations: mapping(1, '1') });
  assert.equal(renewed.status, 201);
  assert.equal((await call('/cooked/reviews', { ...selection, guidanceReviewId })).status, 409);
  assert.equal((await call('/cooked/reviews', { ...selection, guidanceReviewId: (await renewed.json()).id })).status, 201);
});

async function startServer(dir: string) {
  const child = fork('src/main.ts', [], {
    env: { ...process.env, PORT: '0', DEMO_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit', 'ipc']
  });
  const exited = once(child, 'exit');
  assert.ok(child.stdout);
  const lines = createInterface({ input: child.stdout });
  const url = await Promise.race([
    once(lines, 'line').then(([line]) => {
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(String(line));
      assert.ok(match, String(line));
      return match[0];
    }),
    exited.then(([code]) => { throw new Error(`Cooked test server exited at startup (${code})`); })
  ]);
  return { url, async close() { if (child.connected) child.send('shutdown'); await exited; } };
}

test('a real browser collection can re-evaluate after a fresh server process opens its saved data', {
  skip: !hasSnapshot || !process.env.COOKED_RESTART_DATA, timeout: 30_000
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-cooked-browser-restart-'));
  copyFileSync(join(process.env.COOKED_RESTART_DATA!, 'workspace.sqlite'), join(dir, 'workspace.sqlite'));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  t.after(async () => { if (server) await server.close(); rmSync(dir, { recursive: true, force: true }); });
  server = await startServer(dir);
  let call = await client(server.url);
  const list = await call('/cooked/runs');
  assert.equal(list.status, 200);
  const runs = (await list.json()).runs as { id: string; status: string }[];
  const latest = runs.find(run => run.status === 'complete');
  assert.ok(latest);
  const path = `/cooked/runs/${latest.id}`;
  const initial = await call(path);
  assert.equal(initial.status, 200);
  const original = await initial.json();
  assert.ok(['Regression','Possible fix in tested cases','No alert'].includes(original.finding));
  assert.deepEqual(original.observations.map((entry: { after: { ticket: number } }) => entry.after.ticket), [1, 2]);
  const firstExport = await call(`${path}/export`);
  assert.equal(firstExport.status,200);
  const exported=await firstExport.json();
  assert.equal(exported.evidenceState,'available');
  assert.deepEqual(exported.evidenceDiagnostics,original.evidenceDiagnostics);
  assert.deepEqual(exported.candidate.clauses.map((row:{applicability:string})=>row.applicability),
    original.candidate.clauses.map((row:{applicability:string})=>row.applicability));
  const withoutRead = await call(`${path}/reevaluate`, { evidence: 'missing' });
  assert.equal(withoutRead.status, 200);
  assert.equal((await withoutRead.json()).finding, 'Unresolved comparison');
  await server.close();
  server = await startServer(dir);
  call = await client(server.url);
  const saved = await call(path);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).finding, 'Unresolved comparison');
  const exportResponse = await call(`${path}/export`);
  assert.equal(exportResponse.status,200);
  const withheld = await exportResponse.json();
  assert.equal(withheld.evidenceState,'missing');
  assert.equal(withheld.finding,'Unresolved comparison');
  assert.ok(withheld.evidenceDiagnostics.some((row:{code:string})=>row.code==='missing-readback'));
  assert.deepEqual(withheld.records,[]);
  assert.ok(withheld.observations.every((row:{after?:unknown})=>row.after===undefined));
  const restored = await call(`${path}/reevaluate`, { evidence: 'available' });
  assert.equal(restored.status, 200);
  const available = await restored.json();
  assert.equal(available.finding, original.finding);
  assert.equal(available.evidenceDigest, original.evidenceDigest);
  const evidenceDir = process.env.COOKED_EVIDENCE_DIR;
  if (evidenceDir) writeFileSync(join(evidenceDir, 'browser-collection-restart.json'), JSON.stringify({
    evidenceDigest: available.evidenceDigest, observations: available.observations, sourceClaim: available.sourceClaim,
    initially: original.finding, afterRestartWithoutReadback: 'Unresolved comparison', restored: available.finding
  }, null, 2) + '\n');
});

test('a server restart during a Cooked investigation preserves scope and resumes without duplicate charges', {
  skip: !hasSnapshot || !process.env.COOKED_RESTART_DATA, timeout: 45_000
}, async t => {
  const dir=mkdtempSync(join(tmpdir(),'atc-cooked-investigation-restart-'));
  copyFileSync(join(process.env.COOKED_RESTART_DATA!,'workspace.sqlite'),join(dir,'workspace.sqlite'));
  let server:Awaited<ReturnType<typeof startServer>>|undefined;
  t.after(async()=>{if(server)await server.close();rmSync(dir,{recursive:true,force:true});});
  server=await startServer(dir);
  let call=await client(server.url);
  const listed=await call('/cooked/runs');
  assert.equal(listed.status,200);
  const runs=(await listed.json()).runs as {id:string;status:string}[];
  const current=runs.find(run=>run.status==='complete');
  assert.ok(current);
  const restored=await call(`/cooked/runs/${current.id}/reevaluate`,{evidence:'available'});
  assert.equal(restored.status,200);
  const expected=(await restored.json()).finding;
  const pending=await call(`/cooked/runs/${current.id}/investigations`,{key:'process-restart',budget:10,start:'http-only'});
  assert.equal(pending.status,202);
  const {id}=await pending.json();
  await server.close();
  server=await startServer(dir);
  call=await client(server.url);
  const path=`/cooked/investigations/${id}`;
  const read=await call(path);
  assert.equal(read.status,200);
  assert.equal((await read.json()).status,'interrupted');
  const resume=await call(`${path}/resume`,{});
  assert.equal(resume.status,200);
  const deadline=Date.now()+15_000;
  for (;;) {
    const result=await call(path);
    assert.equal(result.status,200);
    const snapshot=await result.json();
    if (snapshot.status==='complete') {
      assert.equal(snapshot.finding,expected);
      const observed=snapshot.events.filter((event:{kind:string})=>event.kind==='observation');
      assert.equal(new Set(observed.map((event:{tool:string})=>event.tool)).size,observed.length);
      assert.equal(observed.reduce((sum:number,item:{cost:number})=>sum+item.cost,0),snapshot.cost);
      assert.ok(snapshot.cost>0 && snapshot.cost<=10);
      return;
    }
    assert.equal(snapshot.status,'running');
    assert.ok(Date.now()<deadline,'investigation remained running');
    await new Promise(resolve=>setTimeout(resolve,100));
  }
});

test('the same real Cooked evidence changes verdict under a new reviewed predicate and survives process restart', {
  skip: !hasSnapshot || process.env.COOKED_HTTP !== '1', timeout: Number(process.env.ATC_COOKED_VERIFY_TIMEOUT_MS ?? 240_000)
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-cooked-process-'));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  t.after(async () => { if (server) await server.close(); rmSync(dir, { recursive: true, force: true }); });
  server = await startServer(dir);
  let call = await client(server.url);
  const candidate = await candidateFor(call);
  async function review(value: number, version: string, baseline = authentic, candidateRevision = mutant) {
    const input = await call('/guidance-reviews', { project: 'cooked', candidate, decision: 'confirm',
      scenario: retryScenario, interpretation: `After the withheld response, allow at most ${value} tickets.`, obligations: mapping(value, version) });
    assert.equal(input.status, 201);
    const response = await call('/cooked/reviews', { confirmed: true, baseline, candidate: candidateRevision,
      guidanceReviewId: (await input.json()).id });
    assert.equal(response.status, 201);
    return (await response.json()).id as string;
  }
  async function run(reviewId: string, sourceRunId?: string) {
    const response = await call(`/cooked/reviews/${reviewId}/run`, { sourceRunId });
    assert.equal(response.status, 201, response.ok ? undefined : await response.text());
    return response.json();
  }
  const forward = await run(await review(1, '1'));
  assert.equal(forward.finding, 'Regression');
  assert.equal(forward.sourceClaim.status, 'Unverified for this run');
  assert.equal(forward.sourceClaim.observed, false);
  assert.equal(forward.binding.scenario, retryScenario);
  assert.deepEqual(forward.observations.map((entry: { after: { ticket: number }; firstServerStatus: number; callerFirstStatus: number }) =>
    [entry.after.ticket, entry.firstServerStatus, entry.callerFirstStatus]), [[1, 200, 504], [2, 200, 504]]);
  const control = await run(await review(1, '1', authentic, authentic), forward.id);
  assert.equal(control.finding, 'No alert');
  const reverse = await run(await review(1, '1', mutant, authentic), forward.id);
  assert.equal(reverse.finding, 'Possible fix in tested cases');
  const relaxed = await run(await review(2, '2'), forward.id);
  assert.equal(relaxed.finding, 'No alert');
  assert.deepEqual(relaxed.observations, forward.observations);
  assert.equal(relaxed.evidenceDigest, forward.evidenceDigest);
  assert.equal((await call(`/cooked/runs/${forward.id}`)).status, 409);
  const missing = await call(`/cooked/runs/${relaxed.id}/reevaluate`, { evidence: 'missing' });
  assert.equal(missing.status, 200);
  assert.equal((await missing.json()).finding, 'Unresolved comparison');
  await server.close();
  server = await startServer(dir);
  call = await client(server.url);
  const persisted = await call(`/cooked/runs/${relaxed.id}`);
  assert.equal(persisted.status, 200);
  assert.equal((await persisted.json()).finding, 'Unresolved comparison');
  const restored = await call(`/cooked/runs/${relaxed.id}/reevaluate`, { evidence: 'available' });
  assert.equal(restored.status, 200);
  const restoredResult = await restored.json();
  assert.equal(restoredResult.finding, 'No alert');
  const evidenceDir = process.env.COOKED_EVIDENCE_DIR;
  if (evidenceDir) writeFileSync(join(evidenceDir, 'reviewed-process-restart.json'), JSON.stringify({
    source: forward.sourceClaim, scenario: retryScenario, observations: forward.observations,
    identicalReadbackDigest: forward.evidenceDigest,
    findings: { forward: forward.finding, control: control.finding, reverse: reverse.finding, amended: relaxed.finding,
      withoutReadback: 'Unresolved comparison', afterRestartAndRestoration: restoredResult.finding },
    resumedOnNewProcess: true
  }, null, 2) + '\n');
});
