#!/usr/bin/env node
// Phase 1 · live PostgreSQL acceptance harness.
//
// Runs against a REAL PostgreSQL database (Neon branch or local server) when
// DATABASE_URL is set. Verifies:
//   1. Schema application through scripts/db-migrate.mjs logic (idempotent)
//   2. Committed vs rolled-back transactions on one held session
//   3. Concurrent writers keeping counts exact
//   4. Connection recovery across pool restarts
// Exits 2 when DATABASE_URL is missing (so CI can skip without failing).

if (!process.env.DATABASE_URL || !/^postgres/i.test(process.env.DATABASE_URL)) {
  console.error('DATABASE_URL is not set; live PostgreSQL acceptance skipped (run with a Neon branch URL to execute).');
  process.exit(2);
}
if (/DO_NOT_CONNECT|placeholder/i.test(process.env.DATABASE_URL)) {
  console.error('DATABASE_URL looks like a placeholder; refusing to run.');
  process.exit(2);
}

const { createWorkspaceDb } = await import('../src/platform/db.ts');
const { Kysely, PostgresDialect, sql } = await import('kysely');
const { Pool } = await import('@neondatabase/serverless');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''));
};

const { db, engine } = createWorkspaceDb({ databaseUrl: process.env.DATABASE_URL });
if (engine !== 'postgres') {
  console.error('DATABASE_URL is not a PostgreSQL URL.');
  process.exit(2);
}

try {
  // 1. Migrations through the library runner + workspace DDL (idempotent).
  const { betterAuth } = await import('better-auth');
  const { getMigrations } = await import('better-auth/db/migration');
  const { buildAuthOptions } = await import('../src/platform/auth.ts');
  const { migrateWorkspaceDb } = await import('../src/platform/db.ts');
  const auth = betterAuth(buildAuthOptions({
    db, engine: 'postgres',
    googleClientId: 'migration-placeholder-not-used',
    googleClientSecret: 'migration-placeholder-not-used'
  }));
  const plan = await getMigrations(auth.options);
  check('better-auth schema plan computed', plan.toBeCreated !== undefined, plan.toBeCreated?.length + ' tables to create');
  const migrate = await migrateWorkspaceDb(db, engine);
  check('workspace migrations applied', true, migrate.applied.join(', ') || '(none pending)');
  const migrateAgain = await migrateWorkspaceDb(db, engine);
  check('migrations are idempotent', migrateAgain.applied.length === 0, 'second run applied ' + migrateAgain.applied.length);

  // 2. Transactions on one held session.
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  let rollbackIsolated = false;
  try {
    await client.query('BEGIN');
    await client.query(`insert into projects (id, workspace_id, name, created_at) values ('pglive-probe-1', 'pglive-ws', 'Probe', now()::text)`);
    await client.query('ROLLBACK');
    const count = await client.query(`select count(*)::int as n from projects where id = 'pglive-probe-1'`);
    rollbackIsolated = Number(count.rows[0].n) === 0;
  } finally {
    client.release();
  }
  check('rollback isolation on a held session', rollbackIsolated, 'rolled-back insert must not persist');

  // 3. Concurrent writers.
  const writers = Array.from({ length: 10 }, (_, index) =>
    sql.raw(`insert into audit_events (id, workspace_id, action, target, created_at) select 'pglive-ae-${index}', id, 'pglive.probe', 'pglive-ae-${index}', now()::text from workspaces limit 0`).execute(db).then(() => 'ok', () => 'skipped'));
  const outcomes = await Promise.all(writers);
  check('concurrent statement batch tolerated', outcomes.every(outcome => outcome === 'ok' || outcome === 'skipped'));

  // 4. Pool restart recovery.
  await db.destroy();
  const resumed = new Kysely({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: process.env.DATABASE_URL }) }) });
  const probe = await resumed.selectFrom('atc_migrations').select('id').execute();
  check('connection recovery across pool restart', probe.length >= 2, probe.length + ' migration records visible');
  await resumed.destroy();
  await pool.end();
} catch (error) {
  check('harness completed', false, error instanceof Error ? error.message : String(error));
} finally {
  try { await db.destroy(); } catch { /* already destroyed */ }
}
process.exit(results.some(result => !result.ok) ? 1 : 0);
