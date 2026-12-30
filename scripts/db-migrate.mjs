#!/usr/bin/env node
// Applies the platform database schema to a PostgreSQL database:
//   1. better-auth core tables (via the library's own migration runner)
//   2. After the Click workspace tables (idempotent, tracked in atc_migrations)
//
// Usage: DATABASE_URL="postgres://..." node scripts/db-migrate.mjs
// The script never reads or writes application rows; it only manages schema.

const { createWorkspaceDb, migrateWorkspaceDb } = await import('../src/platform/db.ts');
const { betterAuth } = await import('better-auth');
const { getMigrations } = await import('better-auth/db/migration');
const { buildAuthOptions } = await import('../src/platform/auth.ts');

const {resolveDatabaseUrl}=await import('../src/platform/server-env.ts');
const {url:databaseUrl,source:databaseVariable}=resolveDatabaseUrl(process.env);
if (!databaseUrl || !/^postgres/i.test(databaseUrl)) {
  console.error('DATABASE_URL or POSTGRES_URL must be set to a postgres:// URL.');
  process.exit(2);
}
if (/DO_NOT_CONNECT|placeholder/i.test(databaseUrl)) {
  console.error('Selected database variable looks like a placeholder. Refusing to connect.');
  process.exit(2);
}

console.log('Migration database variable: '+databaseVariable);
const { db, engine } = createWorkspaceDb({ databaseUrl });
if (engine !== 'postgres') {
  console.error('Expected a postgres database URL.');
  process.exit(2);
}

try {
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
    for (const change of plan.unsafeChanges) console.error(' -', JSON.stringify(change));
    process.exit(3);
  }
  const baResult = await plan.runMigrations();
  console.log('better-auth schema:', JSON.stringify(baResult ?? 'applied'));
  const result = await migrateWorkspaceDb(db, engine);
  console.log('workspace migrations applied:', result.applied.length ? result.applied.join(', ') : '(none pending)');
} finally {
  await db.destroy();
}
console.log('Migration complete.');
