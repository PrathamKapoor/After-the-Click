#!/usr/bin/env node
// Applies the platform database schema to a PostgreSQL database:
//   1. better-auth core tables (via the library's own migration runner)
//   2. After the Click workspace tables (idempotent, tracked in atc_migrations)
//
// Usage:
//   DATABASE_URL="postgres://..." node scripts/db-migrate.mjs
//   DATABASE_URL_UNPOOLED="postgres://..." node scripts/db-migrate.mjs --dry-run
// The script never reads or writes application rows; it only manages schema.
// It never prints connection strings, credentials, or query parameters.

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const unknownArgs = argv.filter(arg => arg !== '--dry-run');
if (unknownArgs.length > 0) {
  console.error('Unknown argument(s): ' + unknownArgs.join(', ') + '. Supported: --dry-run');
  process.exit(2);
}

const redact = (value) => String(value ?? '')
  .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[database URL redacted]')
  .replace(/\batr_[A-Za-z0-9_-]{8,}/g, '[runner token redacted]');

const { createWorkspaceDb, migrateWorkspaceDb, isPostgresUrl, parseDatabaseTarget, formatDatabaseTarget } = await import('../src/platform/db.ts');
const { inspectDatabaseEnv } = await import('../src/platform/server-env.ts');
const { betterAuth } = await import('better-auth');
const { getMigrations } = await import('better-auth/db/migration');
const { buildAuthOptions, isPlaceholderValue } = await import('../src/platform/auth.ts');
const { sql } = await import('kysely');

const inspection = inspectDatabaseEnv(process.env);
if (inspection.ambientPgVariables.length > 0) {
  console.warn('Notice: ambient PG* variables present (names only): ' + inspection.ambientPgVariables.join(', '));
}
if (inspection.neonVariables.length > 0) {
  console.log('Notice: NEON_* variables present (names only): ' + inspection.neonVariables.join(', '));
}
if (inspection.conflicts.length > 0) {
  console.error('Refusing to migrate due to conflicting or malformed database variables:');
  for (const conflict of inspection.conflicts) console.error(' - ' + conflict);
  process.exit(2);
}

const { url: databaseUrl, source: databaseVariable } = inspection.migration;
if (!databaseUrl || !isPostgresUrl(databaseUrl)) {
  console.error('DATABASE_URL_UNPOOLED, POSTGRES_URL_NON_POOLING, DATABASE_URL, or POSTGRES_URL must be set to a postgres:// URL.');
  process.exit(2);
}
if (isPlaceholderValue(databaseUrl)) {
  console.error('Selected database variable (' + databaseVariable + ') looks like a placeholder. Refusing to connect.');
  process.exit(2);
}
const target = parseDatabaseTarget(databaseUrl);
if (!target) {
  console.error('Selected database variable (' + databaseVariable + ') is not a valid PostgreSQL URL with a database name.');
  process.exit(2);
}
const isPooledHost = /-pooler\./i.test(target.host);
console.log('Migration database variable: ' + databaseVariable);
console.log('Migration target (sanitized): ' + formatDatabaseTarget(databaseUrl) + (dryRun ? ' [DRY RUN]' : ''));
if (isPooledHost) {
  console.warn('Warning: target hostname uses a pooler endpoint (-pooler.). Prefer DATABASE_URL_UNPOOLED or POSTGRES_URL_NON_POOLING for DDL migrations; session advisory locking is skipped on pooled endpoints.');
}

const { db, engine } = createWorkspaceDb({ databaseUrl });
if (engine !== 'postgres') {
  console.error('Expected a postgres database URL.');
  process.exit(2);
}

let failed = false;
try {
  const roleRes = await sql.raw(
    'select current_user as role_name, r.rolsuper as is_super, r.rolcreaterole as can_create_role, r.rolcreatedb as can_create_db from pg_catalog.pg_roles r where r.rolname = current_user'
  ).execute(db);
  const role = roleRes.rows[0];
  if (role) {
    console.log(
      'Migration role check:',
      JSON.stringify({
        role: String(role.role_name),
        superuser: Boolean(role.is_super),
        createRole: Boolean(role.can_create_role),
        createDb: Boolean(role.can_create_db)
      })
    );
  }

  const auth = betterAuth(buildAuthOptions({
    db,
    engine,
    // Migration-only placeholders: migrations never invoke providers.
    googleClientId: 'migration-placeholder-not-used',
    googleClientSecret: 'migration-placeholder-not-used'
  }));
  const plan = await getMigrations(auth.options);
  if (plan.unsafeChanges?.length) {
    console.error('Refusing to apply unsafe schema changes automatically:');
    for (const change of plan.unsafeChanges) console.error(' -', redact(JSON.stringify(change)));
    process.exitCode = 3;
    failed = true;
  } else if (dryRun) {
    let appliedIds = [];
    try {
      const existing = await sql.raw('select id from atc_migrations order by id').execute(db);
      appliedIds = existing.rows.map(row => String(row.id));
    } catch {
      appliedIds = [];
    }
    console.log('Dry-run: better-auth plan ready (no mutations executed).');
    console.log('Dry-run: existing workspace migrations:', appliedIds.length ? appliedIds.join(', ') : '(none)');
  } else {
    const applyAll = async () => {
      const baResult = await plan.runMigrations();
      console.log('better-auth schema:', JSON.stringify(baResult ?? 'applied'));
      const result = await migrateWorkspaceDb(db, engine);
      console.log('workspace migrations applied:', result.applied.length ? result.applied.join(', ') : '(none pending)');
    };
    if (isPooledHost) {
      await applyAll();
    } else {
      // Serialize the entire migration run (including better-auth DDL) on a
      // dedicated connection so concurrent startup runs cannot race.
      await db.connection().execute(async conn => {
        const lockRes = await sql.raw('select pg_try_advisory_lock(1635017524, 55) as locked').execute(conn);
        if (!lockRes.rows[0]?.locked) {
          throw new Error('Another migration run holds the advisory lock; aborting.');
        }
        try {
          await applyAll();
        } finally {
          await sql.raw('select pg_advisory_unlock(1635017524, 55)').execute(conn).catch(() => {});
        }
      });
    }
  }
} catch (error) {
  failed = true;
  console.error('Migration failed:', redact(error instanceof Error ? error.message : error));
  process.exitCode = process.exitCode || 1;
} finally {
  await db.destroy().catch(() => {});
}
if (!failed) console.log(dryRun ? 'Dry-run complete.' : 'Migration complete.');
