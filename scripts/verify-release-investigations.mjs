import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const [preparedSnapshot, output] = process.argv.slice(2);
assert.ok(preparedSnapshot && output, 'Usage: node scripts/verify-release-investigations.mjs <prepared-snapshot> <output-directory>');
const snapshot = resolve(preparedSnapshot);
const evidenceDirectory = resolve(output);
const directory = await mkdtemp(join(tmpdir(), 'atc-release-http-'));
const root = fileURLToPath(new URL('../', import.meta.url));
const observations = {};

async function openServer() {
  const child = fork(join(root, 'src/main.ts'), [], {
    cwd: root,
    env: { ...process.env, JUDGE_MODE: '0', PORT: '0', DEMO_DIR: directory, COOKED_SOURCE_DIR: snapshot },
    stdio: ['ignore', 'pipe', 'inherit', 'ipc']
  });
  const exited = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  function close() {
    if (child.connected) child.send('shutdown');
    return exited;
  }
  try {
    const line = await Promise.race([
      once(lines, 'line').then(([line]) => line),
      exited.then(([code]) => { throw new Error(`App process exited before listening with code ${code}`); })
    ]);
    const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(line)?.[0];
    assert.ok(origin, line);
    let cookie = '';
    async function call(path, status, input) {
      const response = await fetch(origin + path, {
        method: input ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' },
        body: input ? JSON.stringify(input) : undefined, signal: AbortSignal.timeout(30_000)
      });
      const body = await response.json();
      assert.equal(response.status, status, `${path}: ${body.error ?? JSON.stringify(body)}`);
      if (path === '/sessions') cookie = response.headers.get('set-cookie').split(';')[0];
      return body;
    }
    await call('/sessions', 200, { account: 'engineer' });
    return { call, close };
  } catch (error) {
    await close();
    throw error;
  }
}

const effects = [
  { id: 'one-ticket', effect: 'ticket', unit: 'tickets' },
  { id: 'one-hold', effect: 'held', unit: 'credits' }
];
const obligations = effects.map(effect => ({ ...effect, semanticVersion: '1', predicate: 'eq', value: 1,
  evidenceRequirements: ['cooked-sqlite-v1'] }));
const selection = { confirmed: true, baseline: 'authentic-9016008', candidate: 'seeded-mutant' };
const exact503 = 'Pickup service unavailable. Please try again.';

async function waitFor(call, path) {
  let deadline = Date.now() + 360_000;
  let phase;
  do {
    const result = await call(path, 200);
    if (result.status === 'complete') return result;
    assert.equal(result.status, 'running', JSON.stringify(result));
    if (result.phase && result.phase !== phase) {
      phase = result.phase;
      deadline = Date.now() + 360_000;
      console.log(`Collection phase: ${phase}`);
    }
    await delay(500);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${path}`);
}

async function collect(call, candidate, scenario, interpretation) {
  console.log(`Starting live collection for ${scenario}.`);
  const approved = await call('/guidance-reviews', 201, { project: 'cooked', candidate, decision: 'confirm',
    scenario, interpretation, obligations });
  const review = await call('/cooked/reviews', 201, { ...selection, guidanceReviewId: approved.id });
  const run = await call(`/cooked/reviews/${review.id}/run`, 202, { background: true });
  return { review: review.id, result: await waitFor(call, `/cooked/runs/${run.id}`) };
}

async function investigate(call, path, key, start = 'http-only', budget = 10) {
  const { id } = await call(`${path}/investigations`, 202, { key, start, budget });
  return waitFor(call, `/cooked/investigations/${id}`);
}

function verifyInvestigation(run, finding, expectedSteps, cost) {
  assert.equal(run.finding, finding);
  assert.equal(run.cost, cost);
  const plans = run.events.filter(({ kind }) => kind === 'plan');
  const reads = run.events.filter(({ kind }) => kind === 'observation');
  assert.deepEqual(plans.map(({ tool, cost }) => [tool, cost]), expectedSteps);
  assert.deepEqual(reads.map(({ tool, cost }) => [tool, cost]), expectedSteps);
  assert.equal(run.events.at(-1)?.kind, 'stop');
  return { finding: run.finding, cost: run.cost, events: run.events, possibilities: run.possibilities };
}

let server;
try {
  await mkdir(evidenceDirectory, { recursive: true });
  server = await openServer();
  let { call } = server;
  const scan = await call('/source-analysis', 200, { project: 'cooked' });
  const candidate = scan.guidance.find(entry => entry.text === exact503 && entry.source.file === 'src/app/api/pickup/route.ts');
  assert.ok(candidate);
  const native = await collect(call, candidate, 'native-503-prewrite', 'After the native pickup service error at the prewrite boundary, retry the identical request once.');
  const nativePath = `/cooked/runs/${native.result.id}`;
  assert.equal(native.result.finding, 'No alert');
  assert.equal(native.result.sourceClaim.observed, true);
  assert.equal(native.result.binding.scenario, 'native-503-prewrite');
  assert.deepEqual(native.result.observations.map(row => [row.firstServerStatus, row.callerFirstStatus, row.retryServerStatus,
    row.callerFirstStatusOrigin, row.after.ticket, row.after.held]), [
    [503, 503, 200, 'native application', 1, 1], [503, 503, 200, 'native application', 1, 1]
  ]);
  const exported = await call(`${nativePath}/export`, 200);
  assert.equal(exported.finding, 'No alert');
  assert.equal(exported.sourceClaim.observed, true);
  assert.equal(exported.scenario, 'native-503-prewrite');
  const nativeReads = [['native-fault-boundary', 1], ['terminal-records', 4]];
  const inspection = await investigate(call, nativePath, 'release-native-http-only');
  observations.native = {
    sourceClaim: native.result.sourceClaim, observations: native.result.observations,
    httpOnly: verifyInvestigation(inspection, 'No alert', nativeReads, 5),
    current: verifyInvestigation(await investigate(call, nativePath, 'release-native-current', 'current'), 'No alert', [], 0),
    noBudget: verifyInvestigation(await investigate(call, nativePath, 'release-native-zero', 'http-only', 0), 'Unresolved comparison', [], 0)
  };
  const wording = `${nativePath}/wording`;
  const draft = (await call(wording, 200, { action: 'save', audience: 'Support',
    text: 'Verify the request in the authorized booking records before advising the user.' })).drafts.find(row => row.audience === 'Support');
  const approved = (await call(wording, 200, { action: 'approve', audience: 'Support', revision: draft.revision })).drafts
    .find(row => row.audience === 'Support');
  assert.equal(approved.approved, true);
  console.log('Native Cooked HTTP 503 recovered, with one ticket and hold per release. Investigation costs 5, 0 and 0.');

  assert.deepEqual(await server.close(), [0, null]);
  server = undefined;
  server = await openServer();
  ({ call } = server);
  const reopened = await call(nativePath, 200);
  assert.equal(reopened.finding, 'No alert');
  assert.deepEqual(reopened.sourceClaim, native.result.sourceClaim);
  assert.equal(reopened.evidenceDigest, native.result.evidenceDigest);
  assert.deepEqual(await call(`/cooked/investigations/${inspection.id}`, 200), inspection);
  assert.equal((await call(wording, 200)).drafts.find(row => row.audience === 'Support').approved, true);
  observations.native.restart = { finding: reopened.finding, evidenceDigest: reopened.evidenceDigest,
    sourceClaimObserved: reopened.sourceClaim.observed, investigationPreserved: true, approvalPreserved: true };

  const missing = await call(`${nativePath}/reevaluate`, 200, { evidence: 'missing' });
  assert.equal(missing.finding, 'Unresolved comparison');
  assert.equal(missing.sourceClaim.observed, false);
  assert.equal(missing.evidenceState, 'missing');
  assert.deepEqual(missing.records, []);
  assert.ok(missing.observations.every(row => row.after === undefined));
  const unapproved = (await call(wording, 200)).drafts.find(row => row.audience === 'Support');
  assert.equal(unapproved.current, false);
  assert.equal(unapproved.approved, false);
  await call(`/cooked/investigations/${inspection.id}`, 409);
  observations.native.withheld = {
    sourceClaimObserved: missing.sourceClaim.observed, approvalInvalidated: !unapproved.approved,
    httpOnly: verifyInvestigation(await investigate(call, nativePath, 'release-native-missing'), 'Unresolved comparison',
      [['native-fault-boundary', 1]], 1)
  };
  const restored = await call(`${nativePath}/reevaluate`, 200, { evidence: 'available' });
  assert.equal(restored.finding, 'No alert');
  assert.equal(restored.sourceClaim.observed, true);
  assert.equal(restored.evidenceDigest, reopened.evidenceDigest);
  assert.equal((await call(wording, 200)).drafts.find(row => row.audience === 'Support').approved, false);
  observations.native.restored = { finding: restored.finding, sourceClaimObserved: restored.sourceClaim.observed,
    evidenceDigest: restored.evidenceDigest, approvalInvalidationPreserved: true };
  const summary = join(evidenceDirectory, 'release-http-investigations.json');
  await writeFile(summary, JSON.stringify(observations, null, 2) + '\n');
  console.log('Fresh process reopened the run, completed investigation and approved wording. Withholding readback abstained at cost 1 and invalidated approval.');

  const saved = await collect(call, candidate, 'saved-response-lost', 'After a committed response is withheld, retry the identical request once.');
  const savedPath = `/cooked/runs/${saved.result.id}`;
  assert.equal(saved.result.finding, 'Regression');
  assert.equal(saved.result.sourceClaim.observed, false);
  assert.deepEqual(saved.result.observations.map(row => [row.firstServerStatus, row.callerFirstStatus, row.retryServerStatus,
    row.callerFirstStatusOrigin, row.after.ticket, row.after.held]), [
    [200, 504, 200, 'injected by local harness', 1, 1], [200, 504, 200, 'injected by local harness', 2, 2]
  ]);
  observations.savedResponse = {
    sourceClaim: saved.result.sourceClaim, observations: saved.result.observations,
    httpOnly: verifyInvestigation(await investigate(call, savedPath, 'release-saved-http-only'), 'Regression',
      [['retry-scope', 1], ['terminal-records', 4]], 5)
  };
  assert.equal((await call(nativePath, 200)).finding, 'No alert');
  await call(`/cooked/reviews/${native.review}/run`, 409, { sourceRunId: saved.result.id });
  await writeFile(summary, JSON.stringify(observations, null, 2) + '\n');
  console.log('Saved-response comparison detected the seeded regression at cost 5. Cross-scenario reuse rejected.');
} finally {
  if (server) await server.close();
  await rm(directory, { recursive: true, force: true });
}
