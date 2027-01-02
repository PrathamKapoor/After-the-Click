import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceDb, migrateWorkspaceDb, workspaceDdlStatements, betterAuthDdlStatements, isPostgresUrl } from '../src/platform/db.ts';

test('workspace migrations apply once and are idempotent', async () => {
  const { db, engine } = createWorkspaceDb({ sqliteFile: ':memory:' });
  try {
    const first = await migrateWorkspaceDb(db, engine);
    assert.equal(engine, 'sqlite');
    assert.deepEqual(first.applied.sort(), ['001-better-auth-core-sqlite', '002-workspace-entities', '003-source-intelligence', '004-execution-layer', '005-investigation-layer', '006-campaign-integrity', '007-guidance-registry', '008-exact-manifest-approval', '009-onboarding-proposal', '010-cancellation-reconciliation', '011-investigation-step-ordinal', '012-reviewed-effect-identities', '013-repair-verification']);
    const second = await migrateWorkspaceDb(db, engine);
    assert.deepEqual(second.applied, []);
    const tables = await db.selectFrom('atc_migrations').select('id').execute();
    assert.deepEqual(tables.map(row => row.id).sort(), ['001-better-auth-core-sqlite', '002-workspace-entities', '003-source-intelligence', '004-execution-layer', '005-investigation-layer', '006-campaign-integrity', '007-guidance-registry', '008-exact-manifest-approval', '009-onboarding-proposal', '010-cancellation-reconciliation', '011-investigation-step-ordinal', '012-reviewed-effect-identities', '013-repair-verification']);
    for (const table of ['workspaces', 'workspace_members', 'projects', 'reviewed_contracts', 'investigations', 'evidence_references', 'audit_events', 'source_snapshots', 'discovered_candidates', 'execution_mappings', 'runner_registrations', 'execution_jobs', 'evidence_records', 'obligations', 'reviewed_effect_identities', 'investigations_ext', 'investigation_steps', 'findings', 'guidance_entries', 'cancellation_reconciliations']) {
      const probe = await db.selectFrom(table as never).selectAll().limit(0).execute();
      assert.deepEqual(probe, []);
    }
  } finally {
    await db.destroy();
  }
});

test('platform DDL covers the build-13 entity set and build-14 source intelligence', () => {
  const workspace = workspaceDdlStatements('sqlite').join('\n');
  for (const entity of ['workspaces', 'workspace_members', 'projects', 'reviewed_contracts', 'investigations', 'evidence_references', 'audit_events', 'source_snapshots', 'discovered_candidates']) {
    assert.match(workspace, new RegExp('create table if not exists ' + entity), entity + ' table must exist in DDL');
  }
  const core = betterAuthDdlStatements('sqlite').join('\n');
  for (const entity of ['"user" (', '"session" (', '"account" (', '"verification" (']) {
    assert.match(core, new RegExp('create table if not exists ' + entity.replace(/[()]/g, m => '\\' + m)), entity + ' better-auth table must exist for sqlite tests');
  }
  assert.deepEqual(betterAuthDdlStatements('postgres'), [], 'postgres better-auth schema is owned by the library migration runner');
});

test('postgres URLs are classified and placeholders refused', () => {
  assert.equal(isPostgresUrl('postgres://user:pass@host/db'), true);
  assert.equal(isPostgresUrl('postgresql://host/db'), true);
  assert.equal(isPostgresUrl('sqlite://local'), false);
  assert.equal(isPostgresUrl(''), false);
});
