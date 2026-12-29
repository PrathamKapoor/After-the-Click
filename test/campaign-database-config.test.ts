import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveDatabaseUrl } from '../src/platform/server-env.ts';

// Build 32 · database URL precedence.
test('POSTGRES_URL is accepted when DATABASE_URL is absent (Vercel Neon integration)', () => {
  assert.deepEqual(resolveDatabaseUrl({ DATABASE_URL: undefined, POSTGRES_URL: 'postgres://neon/db' }), { url: 'postgres://neon/db', source: 'POSTGRES_URL' });
});

test('DATABASE_URL takes documented precedence over POSTGRES_URL', () => {
  assert.deepEqual(
    resolveDatabaseUrl({ DATABASE_URL: 'postgres://explicit/db', POSTGRES_URL: 'postgres://neon/db' }),
    { url: 'postgres://explicit/db', source: 'DATABASE_URL' }
  );
});

test('an empty DATABASE_URL does not shadow POSTGRES_URL', () => {
  assert.deepEqual(
    resolveDatabaseUrl({ DATABASE_URL: '   ', POSTGRES_URL: 'postgres://neon/db' }),
    { url: 'postgres://neon/db', source: 'POSTGRES_URL' }
  );
});

test('neither variable resolves to none', () => {
  assert.deepEqual(resolveDatabaseUrl({}), { url: undefined, source: 'none' });
});
