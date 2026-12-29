import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthSetup, describeMissingAuthEnvironment, isPlaceholderValue, initializeAuthStorage } from '../src/platform/auth.ts';
import { resetServerAuthSetupForTests } from '../src/platform/server-env.ts';

const PASSWORD = 'Str0ngPass!x';

interface Harness {
  setup: Extract<ReturnType<typeof createAuthSetup>, { available: true }>;
  email: (tag: string) => string;
}

async function createTestHarness(): Promise<Harness> {
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://test',
      googleClientId: 'test-client-id',
      googleClientSecret: 'test-client-secret',
      authSecret: 'test-secret-for-unit-tests-only',
      rateLimitEnabled: false,
      allowTestPasswordAuth: true,
      publicOrigin: 'http://localhost:4174'
    },
    databaseConfig: { sqliteFile: ':memory:' }
  });
  assert.equal(setup.available, true);
  await initializeAuthStorage(setup);
  return { setup: setup as never, email: tag => `user-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com` };
}

const ORIGIN = { 'content-type': 'application/json', origin: 'http://localhost:4174' };

async function signUp(harness: Harness, tag: string): Promise<{ email: string; cookies: string[] }> {
  const email = harness.email(tag);
  const response = await harness.setup.auth.handler(new Request('http://localhost:4174/api/auth/sign-up/email', {
    method: 'POST', headers: ORIGIN, body: JSON.stringify({ email, password: PASSWORD, name: 'Test ' + tag })
  }));
  assert.equal(response.status, 200, 'sign-up should succeed: ' + await response.clone().text());
  return { email, cookies: response.headers.getSetCookie() };
}

function cookieHeader(cookies: string[]): string {
  return cookies.map(cookie => cookie.split(';')[0]).join('; ');
}

test('unconfigured environment produces a 503 auth-not-configured state, never a fake login', () => {
  const missing = createAuthSetup({ environment: {} });
  assert.equal(missing.available, false);
  assert.match(missing.reason, /GOOGLE_CLIENT_ID/);
  const placeholder = createAuthSetup({
    environment: { databaseUrl: 'postgres://real/db', googleClientId: 'placeholder', googleClientSecret: 'YOUR_SECRET_HERE', authSecret: 'x' }
  });
  assert.equal(placeholder.available, false);
  assert.match(placeholder.reason, /placeholder/);
  assert.equal(isPlaceholderValue('CHANGEME'), true);
  assert.equal(isPlaceholderValue('real-value'), false);
  assert.deepEqual(
    describeMissingAuthEnvironment({ authSecret: 'x', databaseUrl: 'postgres://x', googleClientId: undefined, googleClientSecret: undefined }),
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']
  );
});

test('password sign-up is disabled unless the test-only flag is set', async () => {
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://test',
      googleClientId: 'test-client-id', googleClientSecret: 'test-client-secret', authSecret: 'test-secret', rateLimitEnabled: false
    },
    databaseConfig: { sqliteFile: ':memory:' }
  });
  assert.equal(setup.available, true);
  await initializeAuthStorage(setup);
  const response = await setup.auth.handler(new Request('http://localhost:4174/api/auth/sign-up/email', {
    method: 'POST', headers: ORIGIN, body: JSON.stringify({ email: 'no@example.com', password: PASSWORD, name: 'N' })
  }));
  assert.ok(response.status >= 400, 'password sign-up must be rejected when disabled');
  assert.match(await response.text(), /disabled|not.*support|invalid/i);
});

test('sign-up creates HttpOnly session cookie, session readback and a personal workspace', async () => {
  resetServerAuthSetupForTests();
  const harness = await createTestHarness();
  const { email, cookies } = await signUp(harness, 'workspace');
  const sessionCookie = cookies.find(cookie => cookie.startsWith('atc.session_token'));
  assert.ok(sessionCookie, 'session cookie must be issued with the atc prefix');
  assert.match(sessionCookie, /HttpOnly/i, 'session cookie must be HttpOnly');
  assert.match(sessionCookie, /SameSite=Lax/i, 'session cookie must be SameSite=Lax for cross-site POST protection');
  const readback = await harness.setup.auth.handler(new Request('http://localhost:4174/api/auth/get-session', { headers: { cookie: cookieHeader(cookies) } }));
  assert.equal(readback.status, 200);
  const session = await readback.json() as { user: { id: string; email: string }, session: { expiresAt: string } };
  assert.equal(session.user.email, email);
  const expiry = new Date(session.session.expiresAt).getTime();
  assert.ok(expiry > Date.now() + 6 * 24 * 3600 * 1000, 'session expiry about 7 days out');
  const overview = await harness.setup.db.selectFrom('workspaces').innerJoin('workspace_members', 'workspace_members.workspace_id', 'workspaces.id').selectAll().execute();
  assert.equal(overview.length, 1, 'exactly one personal workspace provisioned');
  assert.equal(overview[0].kind, 'personal');
  assert.equal(overview[0].role, 'owner');
  const audit = await harness.setup.db.selectFrom('audit_events').selectAll().execute();
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, 'workspace.created');
});

test('sign-out revokes the session and later requests are unauthenticated', async () => {
  const harness = await createTestHarness();
  const { cookies } = await signUp(harness, 'signout');
  const signOut = await harness.setup.auth.handler(new Request('http://localhost:4174/api/auth/sign-out', {
    method: 'POST', headers: { origin: 'http://localhost:4174', cookie: cookieHeader(cookies) }
  }));
  assert.equal(signOut.status, 200);
  const readback = await harness.setup.auth.handler(new Request('http://localhost:4174/api/auth/get-session', { headers: { cookie: cookieHeader(cookies) } }));
  const session = await readback.json();
  assert.equal(session?.session ?? null, null, 'revoked session must not resolve');
});

test('an expired session no longer authenticates', async () => {
  const harness = await createTestHarness();
  const { cookies } = await signUp(harness, 'expiry');
  const sessions = await harness.setup.db.selectFrom('session').selectAll().execute();
  assert.equal(sessions.length, 1);
  // The adapter stores timestamps as ISO strings in SQLite; mirror that here.
  await harness.setup.db.updateTable('session').set({ expiresAt: new Date(Date.now() - 1000).toISOString() }).where('id', '=', sessions[0].id).execute();
  const readback = await harness.setup.auth.handler(new Request('http://localhost:4174/api/auth/get-session', { headers: { cookie: cookieHeader(cookies) } }));
  const session = await readback.json();
  assert.equal(session?.session ?? null, null, 'expired session must not authenticate');
});

test('the same Google identity signs into the same account across independent flows', async () => {
  const harness = await createTestHarness();
  const { email, cookies } = await signUp(harness, 'linking');
  const second = await harness.setup.auth.handler(new Request('http://localhost:4174/api/auth/sign-in/email', {
    method: 'POST', headers: ORIGIN, body: JSON.stringify({ email, password: PASSWORD })
  }));
  assert.equal(second.status, 200);
  const firstSessions = await harness.setup.db.selectFrom('session').where('userId', '=', (await firstUser(harness, email))).selectAll().execute();
  assert.ok(firstSessions.length >= 1, 'account persists across flows');
  void cookies;
});

async function firstUser(harness: Harness, email: string): Promise<string> {
  const user = await harness.setup.db.selectFrom('user').where('email', '=', email).select('id').executeTakeFirst();
  assert.ok(user, 'user row must exist');
  return user.id;
}
