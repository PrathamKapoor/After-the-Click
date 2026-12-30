// Build 65 · Agent E platform isolation, database URL selection, auth boundary,
// sanitization and cancellation-reconciliation adversarial tests.
// Uses Node's built-in SQLite (in-memory) and real platform modules; requires
// installed workspace dependencies (kysely, better-auth, pg) when run via npm test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import {
  createWorkspaceDb,
  migrateWorkspaceDb,
  parseDatabaseTarget,
  formatDatabaseTarget,
  isLoopbackPostgresHost,
  postgresTransport
} from '../src/platform/db.ts';
import {
  resolveDatabaseUrl,
  inspectDatabaseEnv,
  resolvePublicOrigin,
  authEnvironmentFrom
} from '../src/platform/server-env.ts';
import { createAuthSetup, isPlaceholderValue } from '../src/platform/auth.ts';
import { authenticateRunner, completeJob } from '../src/platform/execution.ts';
import {
  getApprovedReconciliation,
  recordCancellationReconciliation,
  approveCancellationReconciliation,
  getCancellationReceipt
} from '../src/platform/cancellation-reconciliation.ts';
import { handleWorkspaceRequest } from '../src/platform/workspace-http.ts';

test('database target parser redacts credentials and query parameters', () => {
  const url = 'postgresql://secret_user:super_secret_pw@ep-cool-pooler.us-east-1.aws.neon.tech:5432/neondb?sslmode=require#frag';
  assert.deepEqual(parseDatabaseTarget(url), {
    protocol: 'postgresql:',
    host: 'ep-cool-pooler.us-east-1.aws.neon.tech',
    port: '5432',
    database: 'neondb'
  });
  const formatted = formatDatabaseTarget(url);
  assert.equal(formatted, 'ep-cool-pooler.us-east-1.aws.neon.tech:5432/neondb');
  assert.doesNotMatch(formatted, /secret_user|super_secret_pw|sslmode|frag/);
  assert.equal(parseDatabaseTarget('postgres://host-only/'), null);
  assert.equal(parseDatabaseTarget('postgres://'), null);
  assert.equal(parseDatabaseTarget('mysql://u:p@host/db'), null);
});

test('loopback postgres host detection and transport validation fail closed', () => {
  for (const host of ['127.0.0.1', '127.0.0.2', 'localhost', 'LOCALHOST.', '[::1]', '::1', '0.0.0.0']) {
    assert.equal(isLoopbackPostgresHost(host), true, host);
  }
  assert.equal(isLoopbackPostgresHost('ep-abc.us-east-1.aws.neon.tech'), false);
  assert.equal(postgresTransport('postgres://u@127.0.0.1:5432/db'), 'tcp-loopback');
  assert.throws(() => postgresTransport('postgres://u@127.0.0.1/db'));
  assert.throws(() => postgresTransport('postgres://u@127.0.0.1:5432/db?sslmode=disable'));
  assert.throws(() => postgresTransport('postgres://u@localhost.:5432/db#frag'));
  assert.equal(postgresTransport('postgresql://u:p@ep-abc.us-east-1.aws.neon.tech/db?sslmode=require'), 'neon-websocket');
  assert.throws(() => postgresTransport('not a url'));
});

test('createWorkspaceDb fails closed on unsupported URL protocols without sqliteFile', () => {
  assert.throws(() => createWorkspaceDb({ databaseUrl: 'mysql://user:pass@host/db' }));
  assert.throws(() => createWorkspaceDb({ databaseUrl: 'pstgres://user:pass@host/db' }));
  assert.throws(() => createWorkspaceDb({ databaseUrl: 'postgres://user:pass@host/' }));
  assert.throws(() => createWorkspaceDb({ databaseUrl: 'postgres://user:pass@DO_NOT_CONNECT/db' }));
  const mem = createWorkspaceDb({ sqliteFile: ':memory:' });
  assert.equal(mem.engine, 'sqlite');
  void mem.db.destroy();
});

test('inspectDatabaseEnv detects conflicts, normalizes Neon pooler pair, and never leaks values', () => {
  const neonPooled = 'postgres://role:secretA@ep-branch-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require';
  const neonDirect = 'postgres://role:secretB@ep-branch.us-east-1.aws.neon.tech/neondb?sslmode=require';
  const ok = inspectDatabaseEnv({
    DATABASE_URL: neonPooled,
    DATABASE_URL_UNPOOLED: neonDirect,
    PGHOST: 'ambient-host',
    NEON_PROJECT_ID: 'proj-123'
  });
  assert.equal(ok.selected.source, 'DATABASE_URL');
  assert.equal(ok.migration.source, 'DATABASE_URL_UNPOOLED');
  assert.deepEqual(ok.conflicts, []);
  assert.deepEqual(ok.ambientPgVariables, ['PGHOST']);
  assert.deepEqual(ok.neonVariables, ['NEON_PROJECT_ID']);
  assert.doesNotMatch(JSON.stringify({ c: ok.conflicts, p: ok.presentVariables, a: ok.ambientPgVariables, n: ok.neonVariables }), /secretA|secretB|ambient-host|proj-123/);

  const conflict = inspectDatabaseEnv({
    DATABASE_URL: 'postgres://u:pw1@host-a.example.invalid/db1',
    POSTGRES_URL: 'postgres://u:pw2@host-b.example.invalid/db2'
  });
  assert.equal(conflict.conflicts.length, 1);
  assert.match(conflict.conflicts[0], /DATABASE_URL and POSTGRES_URL/);
  assert.doesNotMatch(conflict.conflicts[0], /pw1|pw2|host-a|host-b/);

  const badProto = inspectDatabaseEnv({
    DATABASE_URL: 'mysql://u:pw@host/db'
  });
  assert.equal(badProto.conflicts.length, 1);
  assert.match(badProto.conflicts[0], /unsupported database URL protocol/);
  assert.doesNotMatch(badProto.conflicts[0], /pw/);

  assert.deepEqual(resolveDatabaseUrl({ DATABASE_URL: '  postgres://u@h/d  ' }), { url: 'postgres://u@h/d', source: 'DATABASE_URL' });
});

test('resolvePublicOrigin and authEnvironmentFrom fail closed on hosted conflicts and weak config', () => {
  assert.deepEqual(resolvePublicOrigin({ PUBLIC_ORIGIN: '   ', BETTER_AUTH_URL: 'https://atc.invalid' }), {
    origin: 'https://atc.invalid',
    source: 'BETTER_AUTH_URL',
    conflict: false
  });
  const conflictOrigin = resolvePublicOrigin({ PUBLIC_ORIGIN: 'https://a.invalid', BETTER_AUTH_URL: 'https://b.invalid' });
  assert.equal(conflictOrigin.conflict, true);

  const hostedConflictEnv = authEnvironmentFrom({
    VERCEL: '1',
    DATABASE_URL: 'postgres://u:p@host-a.invalid/db1',
    POSTGRES_URL: 'postgres://u:p@host-b.invalid/db2',
    PUBLIC_ORIGIN: 'https://a.invalid',
    BETTER_AUTH_URL: 'https://b.invalid',
    GOOGLE_CLIENT_ID: 'real-client-id',
    GOOGLE_CLIENT_SECRET: 'real-client-secret',
    BETTER_AUTH_SECRET: 'synthetic-very-long-random-secret-0123456789'
  });
  assert.equal(hostedConflictEnv.secureCookies, true);
  assert.ok(hostedConflictEnv.configurationError);
  const setup = createAuthSetup({ environment: hostedConflictEnv });
  assert.equal(setup.available, false);

  assert.equal(isPlaceholderValue('postgres://user:changeme@host/db'), true);
  assert.equal(isPlaceholderValue('my-placeholder-value'), true);
  assert.equal(isPlaceholderValue('change-me'), true);
  assert.equal(isPlaceholderValue('replace-me'), true);
  assert.equal(isPlaceholderValue('user@example.com'), false);
  assert.equal(isPlaceholderValue('real-value'), false);

  const base = {
    databaseUrl: 'postgres://u:p@db.invalid/atc',
    googleClientId: 'real-client-id',
    googleClientSecret: 'real-client-secret',
    authSecret: 'synthetic-very-long-random-secret-0123456789',
    publicOrigin: 'https://atc.invalid',
    secureCookies: true
  };
  assert.equal(createAuthSetup({ environment: { ...base, publicOrigin: 'https://localhost' } }).available, false);
  assert.equal(createAuthSetup({ environment: { ...base, publicOrigin: 'https://127.0.0.1:443' } }).available, false);
  assert.equal(createAuthSetup({ environment: { ...base, authSecret: 'a'.repeat(40) } }).available, false);
  assert.equal(createAuthSetup({ environment: { ...base, authSecret: ' '.repeat(40) } }).available, false);
  assert.equal(createAuthSetup({ environment: { ...base, databaseUrl: 'postgres://u:p@db.invalid/' } }).available, false);
});

test('authenticateRunner fails closed on malformed expires_at and completeJob redacts failure secrets', async () => {
  const { db, engine } = createWorkspaceDb({ sqliteFile: ':memory:' });
  try {
    await migrateWorkspaceDb(db, engine);
    const now = new Date().toISOString();
    await db.insertInto('user').values({ id: 'u1', name: 'u1', email: 'u1@qa.local', emailVerified: 1, image: null, createdAt: now, updatedAt: now }).execute();
    await db.insertInto('workspaces').values({ id: 'w1', name: 'w', kind: 'personal', owner_user_id: 'u1', created_at: now }).execute();
    await db.insertInto('projects').values({ id: 'p1', workspace_id: 'w1', name: 'p', created_at: now }).execute();
    const token = 'atr_test_invalid_expiry_token_123456';
    const hash = createHash('sha256').update(token).digest('hex');
    await db.insertInto('runner_registrations').values({
      id: 'r1', project_id: 'p1', credential_hash: hash, capabilities: '[]',
      status: 'active', expires_at: 'not-a-timestamp', created_by: 'u1', created_at: now, last_seen_at: null
    }).execute();
    await assert.rejects(() => authenticateRunner(db, 'Bearer ' + token), { status: 403 });

    const validExpiry = new Date(Date.now() + 60_000).toISOString();
    const token2 = 'atr_test_valid_runner_token_12345678';
    const hash2 = createHash('sha256').update(token2).digest('hex');
    await db.insertInto('runner_registrations').values({
      id: 'r2', project_id: 'p1', credential_hash: hash2, capabilities: '[]',
      status: 'active', expires_at: validExpiry, created_by: 'u1', created_at: now, last_seen_at: null
    }).execute();
    const manifest = JSON.stringify({ revisionDigest: 'a'.repeat(64), scenario: 's', steps: [{ argv: ['node'] }], budgets: { totalTimeoutMs: 1000, maxBufferBytes: 1024 } });
    await db.insertInto('execution_jobs').values({
      id: 'j1', project_id: 'p1', runner_id: 'r2', kind: 'comparison',
      manifest, manifest_digest: createHash('sha256').update(manifest).digest('hex'),
      status: 'running', requested_by: 'u1', requested_at: now, leased_at: now, heartbeat_at: now,
      completed_at: null, result_digest: null, result: null, failure: null
    }).execute();
    const res = await completeJob(db, { runnerId: 'r2', projectId: 'p1' }, 'j1', now, {
      ok: false,
      failure: 'failed connecting to postgres://admin:s3cr3t@db.internal:5432/prod with atr_live_secret_token_xyz'
    });
    assert.equal(res.accepted, true);
    const saved = await db.selectFrom('execution_jobs').where('id', '=', 'j1').select('failure').executeTakeFirstOrThrow();
    assert.doesNotMatch(saved.failure ?? '', /s3cr3t|admin|db\.internal|atr_live_secret_token_xyz/);
    assert.match(saved.failure ?? '', /\[database URL redacted\]/);
    assert.match(saved.failure ?? '', /\[runner token redacted\]/);
  } finally {
    await db.destroy();
  }
});

test('B65-ADV-02 & B65-ADV-11: reconciliation fails closed on corrupt approved_at, matches canonical scope keys, and rejects duplicate active approvals', async () => {
  const { db, engine } = createWorkspaceDb({ sqliteFile: ':memory:' });
  try {
    await migrateWorkspaceDb(db, engine);
    const now = new Date().toISOString();
    const actor = { user: { id: 'owner' }, session: { id: 's1', expiresAt: now } };
    const identity = { runnerId: 'runner', projectId: 'project' };
    await db.insertInto('user').values({ id: 'owner', name: 'owner', email: 'owner@qa.local', emailVerified: 1, image: null, createdAt: now, updatedAt: now }).execute();
    await db.insertInto('workspaces').values({ id: 'workspace', name: 'ws', kind: 'personal', owner_user_id: 'owner', created_at: now }).execute();
    await db.insertInto('workspace_members').values({ workspace_id: 'workspace', user_id: 'owner', role: 'owner', created_at: now }).execute();
    await db.insertInto('projects').values({ id: 'project', workspace_id: 'workspace', name: 'p', created_at: now }).execute();
    await db.insertInto('source_snapshots').values({ id: 'snap', project_id: 'project', digest: 'a'.repeat(64), file_count: 1, byte_count: 1, origin: 'upload', repository_ref: null, created_by: 'owner', created_at: now }).execute();
    await db.insertInto('obligations').values({ id: 'obl', project_id: 'project', snapshot_id: 'snap', kind: 'at_most_once', predicate: '{}', title: 't', description: 'd', required_evidence: '[]', limitations: '[]', review_state: 'approved', revision_digest: 'a'.repeat(64), created_at: now, updated_at: now }).execute();
    await db.insertInto('runner_registrations').values({ id: 'runner', project_id: 'project', credential_hash: 'h', capabilities: '[]', status: 'active', expires_at: new Date(Date.now() + 60_000).toISOString(), created_by: 'owner', created_at: now }).execute();
    const config = { kind: 'sqlite-readback-v1', file: '/tmp/synthetic-only.sqlite', table: 'orders', idColumn: 'id', correlationColumn: 'request_id', correlationKey: 'key', operation: 'order', collectorId: 'reader', scriptSha256: 'b'.repeat(64) };
    const manifest = JSON.stringify({ revisionDigest: 'a'.repeat(64), steps: [{ argv: ['node'], producesEvidence: [{ collector: 'sqlite', effectId: 'effect', uri: JSON.stringify(config) }] }] });
    await db.insertInto('execution_jobs').values({ id: 'job', project_id: 'project', runner_id: 'runner', kind: 'comparison', manifest, manifest_digest: createHash('sha256').update(manifest).digest('hex'), status: 'cancelled', requested_by: 'owner', requested_at: now, leased_at: now, completed_at: now }).execute();
    await db.insertInto('investigations_ext').values({ id: 'inv', project_id: 'project', obligation_id: 'obl', status: 'cancelled', checkpoint: JSON.stringify({ phase: 'awaiting_runner', jobId: 'job' }), requested_by: 'owner', created_at: now, updated_at: now }).execute();

    // First approval succeeds; second concurrent active approval returns 409.
    const first = await approveCancellationReconciliation(db, actor, 'project', 'inv', { consent: true, collectorId: 'reader' });
    await assert.rejects(() => approveCancellationReconciliation(db, actor, 'project', 'inv', { consent: true, collectorId: 'reader' }), { status: 409 });

    // Key-order independent scope match works in getCancellationReceipt.
    const stored = await db.selectFrom('cancellation_reconciliations').where('id', '=', first.id).selectAll().executeTakeFirstOrThrow();
    const parsedScope = JSON.parse(stored.scope_json);
    const reorderedScopeJson = JSON.stringify(Object.fromEntries(Object.entries(parsedScope).reverse()));
    await db.updateTable('cancellation_reconciliations').set({
      scope_json: reorderedScopeJson,
      scope_digest: createHash('sha256').update(reorderedScopeJson).digest('hex')
    }).where('id', '=', first.id).execute();
    const fetched = await getApprovedReconciliation(db, identity, first.id);
    assert.equal(fetched.id, first.id);

    // B65-ADV-02: corrupt approved_at MUST fail closed (never NaN bypass).
    await db.updateTable('cancellation_reconciliations').set({ approved_at: 'not-a-date' }).where('id', '=', first.id).execute();
    await assert.rejects(() => getApprovedReconciliation(db, identity, first.id), /expired/i);
    await assert.rejects(() => recordCancellationReconciliation(db, identity, first.id, {
      scopeDigest: createHash('sha256').update(reorderedScopeJson).digest('hex'),
      status: 'unavailable',
      observedAt: new Date().toISOString()
    }), /expired/i);

    const receiptView = await getCancellationReceipt(db, actor, 'project', 'inv');
    assert.equal(receiptView.reconciliations[0].receiptIntegrity, 'not-present');
  } finally {
    await db.destroy();
  }
});

test('workspace routes reject unknown fifth segments on jobs and investigation-runs', async () => {
  const { db, engine } = createWorkspaceDb({ sqliteFile: ':memory:' });
  try {
    await migrateWorkspaceDb(db, engine);
    const fakeSetup = {
      available: true,
      db,
      engine,
      auth: { api: { getSession: async () => ({ user: { id: 'u1' }, session: { id: 's1', expiresAt: new Date(Date.now() + 60_000) } }) } }
    };
    const r1 = await handleWorkspaceRequest(fakeSetup, new Request('https://atc.invalid/api/workspace/projects/p1/jobs/j1/bogus'));
    assert.equal(r1.status, 404);
    const r2 = await handleWorkspaceRequest(fakeSetup, new Request('https://atc.invalid/api/workspace/projects/p1/investigation-runs/i1/bogus'));
    assert.equal(r2.status, 404);
  } finally {
    await db.destroy();
  }
});
