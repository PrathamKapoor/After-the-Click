import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, resolveSession } from '../src/platform/workspace-http.ts';
import { guidanceRegistry } from '../src/platform/registry.ts';
import type { AuthSetup } from '../src/platform/auth.ts';

const ORIGIN = 'http://localhost:4174';
const PASSWORD = 'Str0ngPass!x';
const SOURCE_WITH_WORDING = `import express from 'express';
const app = express();
app.post('/bookings', (req, res) => {
  db.prepare('INSERT INTO bookings (id) VALUES (?)').run(req.body.id);
  res.status(503).json({ error: 'Pickup service unavailable. Please try again.' });
});
`;

type Available = Extract<AuthSetup, { available: true }>;

interface Harness { setup: Available; cookies: string; workspaceId: string; projectId: string; firstSnapshot: { snapshotId: string; digest: string } }

async function createHarness(tag: string): Promise<Harness> {
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://registry-' + tag,
      googleClientId: 'test-client-id', googleClientSecret: 'test-client-secret',
      authSecret: 'test-secret-for-unit-tests-only', allowTestPasswordAuth: true,
      rateLimitEnabled: false, publicOrigin: ORIGIN
    },
    databaseConfig: { sqliteFile: ':memory:' }
  }) as Available;
  await initializeAuthStorage(setup);
  const email = `${tag}-${Date.now()}@example.com`;
  const response = await setup.auth.handler(new Request(ORIGIN + '/api/auth/sign-up/email', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD, name: 'Registry' })
  }));
  assert.equal(response.status, 200);
  const cookies = response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const session = await resolveSession(setup, new Request(ORIGIN + '/', { headers: { cookie: cookies } }));
  assert.ok(session);
  const req = (p: string, m: string | { method?: string; body?: unknown } = 'GET', b?: unknown) => {
    const init = typeof m === 'string' ? { method: m, body: b } : { method: m.method ?? 'GET', body: m.body };
    return new Request(ORIGIN + p, { method: init.method, headers: { 'content-type': 'application/json', cookie: cookies }, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  };
  const overview = await (await handleWorkspaceRequest(setup, req('/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(setup, req(`/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Registry ' + tag } }))).json() as { id: string };
  const firstSnapshot = await (await handleWorkspaceRequest(setup, req(`/api/workspace/projects/${project.id}/source`, {
    method: 'POST', body: { origin: 'upload', files: [{ path: 'server.js', content: SOURCE_WITH_WORDING }] }
  }))).json() as { snapshotId: string; digest: string };
  return { setup, cookies, workspaceId, projectId: project.id, firstSnapshot };
}

test('guidance registry: real user-facing wording from source, not route labels (Build 33A.5)', { concurrency: false }, async () => {
  const harness = await createHarness('wording');
  await handleWorkspaceRequest(harness.setup, req(harness, '/api/workspace/projects/' + harness.projectId + '/obligations', 'POST', { snapshotId: harness.firstSnapshot.snapshotId }));
  const registry = await guidanceRegistry(harness.setup.db, await realSession(harness) as never, harness.projectId);
  assert.ok(registry.length >= 1, 'guidance entries exist');
  const wordingEntry = registry.find(entry => /please try again/i.test(entry.wording));
  assert.ok(wordingEntry, 'actual user-facing wording appears: ' + JSON.stringify(registry.map(g => g.wording)));
  assert.equal(/please try again/i.test(wordingEntry?.wording ?? ''), true);
  assert.equal(wordingEntry?.stale, false, 'entries from the latest snapshot are not stale');
  assert.ok(wordingEntry?.obligations.every(obligation => obligation.revisionDigest === harness.firstSnapshot.digest));
});

test('guidance registry: staleness is computed against the latest revision (Build 33A.5)', { concurrency: false }, async () => {
  const harness = await createHarness('stale');
  await handleWorkspaceRequest(harness.setup, req(harness, '/obligations', 'POST', { snapshotId: harness.firstSnapshot.snapshotId }));
  // Import a changed source: the older revision's obligations become stale.
  const second = await (await handleWorkspaceRequest(harness.setup, req(harness, '/source', 'POST', { origin: 'upload', files: [{ path: 'server.js', content: SOURCE_WITH_WORDING + "\napp.post('/refunds', h);\n" }] }))).json() as { snapshotId: string; digest: string };
  assert.ok(second.snapshotId, 'second import returns a snapshot: ' + JSON.stringify(second));
  await handleWorkspaceRequest(harness.setup, req(harness, '/obligations', 'POST', { snapshotId: second.snapshotId }));
  // Seed a second-source obligation row pointing at the OLD revision to
  // simulate an obligation left stale by the change.
  const old = await harness.setup.db.selectFrom('obligations').where('snapshot_id', '=', harness.firstSnapshot.snapshotId).select(['id', 'kind', 'title', 'candidate_id', 'effect_id', 'revision_digest', 'review_state', 'operation']).executeTakeFirst();
  assert.ok(old, 'an older-revision obligation exists');
  await harness.setup.db.insertInto('obligations').values({
    id: 'obl-stale-' + randomUUID(), project_id: harness.projectId, snapshot_id: second.snapshotId,
    kind: old!.kind, predicate: '{"effect":"bookings","expectation":"count_at_most_one"}',
    title: old!.title, description: 'Stale', entity: null, operation: null,
    effect_id: old!.effect_id, required_evidence: 'x', limitations: 'x',
    review_state: 'approved', reviewed_by: null, reviewed_at: null,
    revision_digest: harness.firstSnapshot.digest, candidate_id: old!.candidate_id,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }).execute();
  const registry = await guidanceRegistry(harness.setup.db, await realSession(harness) as never, harness.projectId);
  const staleEntries = registry.filter(entry => entry.stale);
  assert.ok(staleEntries.length >= 1, 'entries whose obligations predate the latest revision are marked stale');
  assert.ok(registry.every(entry => typeof entry.stale === 'boolean'), 'staleness is computed, never a constant');
});

test('guidance registry: superseded verification propagates from evidence withdrawal (Build 33A.3)', { concurrency: false }, async () => {
  const harness = await createHarness('supersede');
  await handleWorkspaceRequest(harness.setup, req(harness, '/obligations', 'POST', { snapshotId: harness.firstSnapshot.snapshotId }));
  const obligations = await (await handleWorkspaceRequest(harness.setup, req(harness, '/obligations'))).json() as { obligations: { id: string; kind: string }[] };
  const target = obligations.obligations.find(o => o.kind === 'at_most_once');
  assert.ok(target);
  // Insert a completed investigation with a supported verdict plus a finding,
  // then supersede the finding (as evidence withdrawal does).
  const investigationId = 'inv-' + randomUUID();
  const now = new Date().toISOString();
  await harness.setup.db.insertInto('investigations_ext').values({
    id: investigationId, project_id: harness.projectId, obligation_id: target.id,
    status: 'complete', budget_cents: 0, spent_steps: 1,
    plan: null, checkpoint: '{"phase":"done"}', conclusion: 'supported by evidence', verdict: 'supported',
    requested_by: 'test', created_at: now, updated_at: now
  }).execute();
  await harness.setup.db.insertInto('findings').values({
    id: 'fnd-' + randomUUID(), investigation_id: investigationId, project_id: harness.projectId,
    title: 'Held safe', severity: 'informational', verdict: 'supported', obligation_id: target.id,
    expected_behavior: 'x', observed_behavior: 'x', evidence_refs: '[]',
    revision_digest: harness.firstSnapshot.digest, limitations: 'x',
    remediation: 'none', remediation_verified: 0,
    superseded_at: null, superseded_reason: null, created_at: now
  }).execute();
  let registry = await guidanceRegistry(harness.setup.db, await realSession(harness) as never, harness.projectId);
  assert.equal(registry.flatMap(entry => entry.obligations).find(obligation => obligation.id === target.id)?.verification, 'superseded',
    'old positive verdicts without a current recorded evaluation must not be presented as verified');
  await harness.setup.db.insertInto('investigation_steps').values({
    id:'step-' + randomUUID(),investigation_id:investigationId,seq:1,kind:'evaluation',
    detail:JSON.stringify({evaluatorVersion:'atc-eval-5',verdict:'supported'}),job_id:null,evidence_ids:'[]',state:'done',created_at:now
  }).execute();
  registry = await guidanceRegistry(harness.setup.db, await realSession(harness) as never, harness.projectId);
  assert.equal(registry.flatMap(entry => entry.obligations).find(obligation => obligation.id === target.id)?.verification,'superseded',
    'a known historical evaluator cannot be treated as the current one');
  const {EVALUATOR_VERSION} = await import('../src/platform/obligations.ts');
  await harness.setup.db.insertInto('investigation_steps').values({
    id:'step-' + randomUUID(),investigation_id:investigationId,seq:2,kind:'evaluation',
    detail:JSON.stringify({evaluatorVersion:EVALUATOR_VERSION,verdict:'supported'}),job_id:null,evidence_ids:'[]',state:'done',created_at:now
  }).execute();
  registry = await guidanceRegistry(harness.setup.db, await realSession(harness) as never, harness.projectId);
  const entryWithVerdict = registry.flatMap(entry => entry.obligations).find(obligation => obligation.id === target.id);
  assert.equal(entryWithVerdict?.verification, 'superseded', 'a current evaluator label alone cannot establish current verification without cited receipt anchors');
  // Legacy fabricated positive result remains historical through withdrawal.
  // The actual positive-to-withdrawn transition is exercised independently
  // by the runner-backed build54-receipt-integrity test.
  await harness.setup.db.updateTable('findings').set({
    superseded_at: now, superseded_reason: 'evidence withdrawn'
  }).where('investigation_id', '=', investigationId).execute();
  registry = await guidanceRegistry(harness.setup.db, await realSession(harness) as never, harness.projectId);
  const entryAfter = registry.flatMap(entry => entry.obligations).find(obligation => obligation.id === target.id);
  assert.equal(entryAfter?.verification, 'superseded', 'the registry must show superseded verification after withdrawal');
  assert.equal(entryAfter?.superseded, true);
});

function req(harness: Harness, suffix: string, m = 'GET', b?: unknown): Request {
  return new Request(ORIGIN + '/api/workspace/projects/' + harness.projectId + suffix, {
    method: m,
    headers: { 'content-type': 'application/json', cookie: harness.cookies },
    body: b === undefined ? undefined : JSON.stringify(b)
  });
}

async function realSession(harness: Harness): Promise<never> {
  const session = await resolveSession(harness.setup, new Request(ORIGIN + '/', { headers: { cookie: harness.cookies } }));
  assert.ok(session);
  return session as never;
}
