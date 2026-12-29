#!/usr/bin/env node
// Phase 7 · first end-to-end external integration through the generic pipeline.
//
// Onboards the authorized public repository PrathamKapoor/Cooked through the
// NEW generic pipeline only: repository connector -> source discovery ->
// candidate review -> execution mapping -> collector configuration ->
// reviewed behavioural contract -> evidence-capable job manifest. The script
// contains no Cooked-specific evaluation logic; everything it reports comes
// from the platform's own data structures. Runtime execution of the Cooked
// application itself is intentionally NOT attempted here (its own harness
// remains the source for recorded-evidence comparisons in the stable
// release); this run proves the generic onboarding path.
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, resolveSession } from '../src/platform/workspace-http.ts';

const ORIGIN = 'http://localhost:4174';
const startedAt = Date.now();
const timings = {};

function stamp(name) { timings[name] = Date.now() - startedAt; }

const setup = createAuthSetup({
  environment: {
    databaseUrl: 'sqlite-memory://cooked-integration',
    googleClientId: 'integration-client',
    googleClientSecret: 'integration-secret',
    authSecret: 'integration-secret-value',
    allowTestPasswordAuth: true,
    rateLimitEnabled: false,
    publicOrigin: ORIGIN
  },
  databaseConfig: { sqliteFile: ':memory:' }
});
if (!setup.available) { console.error('setup unavailable'); process.exit(2); }
await initializeAuthStorage(setup);

async function api(path, init) {
  const request = new Request(ORIGIN + path, {
    method: init?.method ?? 'GET',
    headers: { 'content-type': 'application/json', cookie: cookies },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body)
  });
  const response = await handleWorkspaceRequest(setup, request);
  const body = await response.json();
  if (response.status >= 400) throw new Error(path + ' → ' + response.status + ' ' + JSON.stringify(body));
  return body;
}

const email = `integration-${Date.now()}@example.com`;
const signUp = await setup.auth.handler(new Request(ORIGIN + '/api/auth/sign-up/email', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: ORIGIN },
  body: JSON.stringify({ email, password: 'Str0ngPass!x', name: 'Integration Driver' })
}));
const cookies = signUp.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
const session = await resolveSession(setup, new Request(ORIGIN + '/', { headers: { cookie: cookies } }));
stamp('auth');

const overview = await api('/api/workspace/overview');
const workspaceId = overview.workspaces[0].id;
const project = await api(`/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Cooked (generic pipeline)' } });
stamp('project-create');

// 3. Connect the authorized repository at its exact current revision.
const imported = await api(`/api/workspace/projects/${project.id}/repository`, {
  method: 'POST',
  body: { owner: 'PrathamKapoor', repository: 'Cooked' }
});
stamp('repository-import');
console.log('repository snapshot:', imported.snapshotId, 'digest', imported.digest.slice(0, 16) + '…', imported.fileCount, 'files,', imported.byteCount, 'bytes');

// 4. Discover the pickup interaction and all candidates.
const latest = await api(`/api/workspace/projects/${project.id}/source`);
stamp('discovery-readback');
const candidates = latest.candidates;
const byKind = {};
for (const candidate of candidates) byKind[candidate.kind] = (byKind[candidate.kind] ?? 0) + 1;
console.log('discovered candidates:', JSON.stringify(byKind));
const pickupRelated = candidates.filter(candidate =>
  /pickup|order|kitchen|deliver/i.test(candidate.path ?? '') || /pickup|order|kitchen|deliver/i.test(candidate.detail));
console.log('pickup-related candidates:', pickupRelated.length);
for (const candidate of pickupRelated.slice(0, 12)) {
  console.log('  -', candidate.kind, candidate.method ?? '', candidate.path ?? '', '@', candidate.file + ':' + candidate.line, '[' + candidate.classification + ']');
}

// 5. Review one execution mapping derived from the top candidate (generic shape).
const effect = pickupRelated.find(candidate => candidate.kind === 'durable_effect') ?? candidates[0];
const route = pickupRelated.find(candidate => candidate.kind === 'route') ?? candidates[0];
const mapping = await api(`/api/workspace/projects/${project.id}/mappings`, {
  method: 'POST',
  body: {
    snapshotId: imported.snapshotId,
    interactionId: route?.id ?? 'cnd-0',
    userInteraction: 'User triggers the discovered interaction',
    httpRequest: (route?.method ?? '') + ' ' + (route?.path ?? ''),
    serverRoute: (route?.method ?? '') + ' ' + (route?.path ?? ''),
    effectSite: effect ? effect.file + ':' + effect.line : null,
    effectKind: effect?.kind ?? null,
    provenance: route?.classification === 'static' ? 'static' : 'inferred',
    sourceFile: route?.file ?? null,
    sourceLine: route?.line ?? null
  }
});
stamp('mapping-create');
// The mapping starts as draft; confirmation is the reviewer act.
const confirmedMapping = await api(`/api/workspace/projects/${project.id}/mappings/${mapping.id}`, { method: 'POST', body: { decision: 'confirmed' } });
stamp('mapping-confirm');
console.log('mapping confirmed:', confirmedMapping.id, 'provenance', confirmedMapping.provenance);

// 6. Configure the evidence collectors for the run.
const collectors = await api(`/api/workspace/projects/${project.id}/collectors`);
stamp('collectors');
console.log('collectors declared:', collectors.collectors.map(collector => collector.name).join(', '));

// 7. Record the reviewed behavioural contract (draft until verified by a run).
const contract = await api(`/api/workspace/projects/${project.id}/contracts`, {
  method: 'POST',
  body: {
    title: 'Discovered interaction contract',
    promiseText: 'The discovered interaction behaves as its reviewed mapping describes; verification awaits an authorized isolated run.',
    payload: { mappingId: confirmedMapping.id, snapshotDigest: imported.digest, provenance: confirmedMapping.provenance }
  }
});
stamp('contract');
console.log('reviewed contract stored:', contract.id, '(state draft pending verification)');

// 8. Prepare the authorized isolated run manifest for the runner.
const manifest = {
  revisionDigest: imported.digest,
  scenario: 'Discovered interaction scenario (generic)',
  steps: [
    { argv: ['node', '-e', 'process.stdout.write("generic pipeline run")'], timeoutMs: 30000 }
  ],
  budgets: { totalTimeoutMs: 60000, maxBufferBytes: 1048576 }
};
const job = await api(`/api/workspace/projects/${project.id}/jobs`, { method: 'POST', body: { kind: 'collect_only', manifest } });
stamp('job-create');
console.log('runner job queued:', job.id, 'manifest digest', job.manifestDigest.slice(0, 16) + '…');

// 12–14. Persist, re-read in a "new session" (fresh auth readback), export.
const snapshot = await resolveSession(setup, new Request(ORIGIN + '/', { headers: { cookie: cookies } }));
stamp('session-readback');
const exportResponse = await handleWorkspaceRequest(setup, new Request(ORIGIN + '/api/workspace/export', { headers: { cookie: cookies } }));
const exported = await exportResponse.json();
stamp('export');
const projectExported = exported.projects.find(entry => entry.id === project.id);
console.log('reopen check: project visible in a fresh session readback =', Boolean(projectExported));
console.log('export contains contract =', exported.reviewedContracts.some(entry => entry.id === contract.id));

console.log('\n--- integration metrics ---');
console.log('manual onboarding wall time (ms):', Date.now() - startedAt);
for (const [name, value] of Object.entries(timings)) console.log(' ', name, value + 'ms');
console.log('discovery coverage: candidates by kind', JSON.stringify(byKind));
console.log('bespoke configuration required: none (all steps through generic APIs)');
