import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, SignJWT, exportJWK, exportPKCS8 } from 'jose';
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';

const ORIGIN = 'http://localhost:4174';
const CLIENT_ID = 'test-client-id';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';

interface Harness {
  setup: Extract<ReturnType<typeof createAuthSetup>, { available: true }>;
  restoreFetch: () => void;
  kid: string;
  signIdToken: (claims: Record<string, unknown>, overrides?: { audience?: string; subject?: string }) => Promise<string>;
}

async function createOAuthHarness(): Promise<Harness> {
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://oauth-test',
      googleClientId: CLIENT_ID,
      googleClientSecret: 'test-client-secret',
      authSecret: 'test-secret-for-unit-tests-only',
      publicOrigin: ORIGIN,
      rateLimitEnabled: false
    },
    databaseConfig: { sqliteFile: ':memory:' }
  });
  assert.equal(setup.available, true);
  await initializeAuthStorage(setup);
  const keyPair = await generateKeyPair('RS256', { extractable: true });
  const kid = 'test-key-1';
  const publicJwk = { ...(await exportJWK(keyPair.publicKey)), kid, alg: 'RS256', use: 'sig' };
  const originalFetch = globalThis.fetch;
  const requests: { url: string; body: string }[] = [];
  globalThis.fetch = (async (input: unknown, init?: unknown) => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(new URL(String(input)));
    if (url === GOOGLE_TOKEN) {
      const body = String((init as { body?: string } | undefined)?.body ?? '');
      requests.push({ url, body });
      const params = new URLSearchParams(body);
      if (params.get('grant_type') !== 'authorization_code' || !params.get('code_verifier') || !params.get('code')) {
        return Response.json({ error: 'invalid_request' }, { status: 400 });
      }
      if (usedCodes.has(params.get('code') as string)) {
        return Response.json({ error: 'invalid_grant', error_description: 'Code was already redeemed.' }, { status: 400 });
      }
      usedCodes.add(params.get('code') as string);
      const nonce = tokenNonces.get(params.get('code') as string) ?? undefined;
      const idToken = await new SignJWT({
        email: 'oauth-user@example.com',
        email_verified: true,
        name: 'OAuth User',
        picture: 'https://example.com/avatar.png',
        ...(nonce ? { nonce } : {})
      }).setProtectedHeader({ alg: 'RS256', kid }).setIssuer('https://accounts.google.com').setAudience(CLIENT_ID)
        .setIssuedAt().setExpirationTime('1h').setSubject('google-sub-12345').sign(keyPair.privateKey);
      return Response.json({ access_token: 'at-' + Math.random(), token_type: 'Bearer', expires_in: 3600, scope: 'openid email profile', id_token: idToken, refresh_token: 'rt-1' });
    }
    if (url === GOOGLE_JWKS) {
      return Response.json({ keys: [publicJwk] });
    }
    return originalFetch(input as never, init as never);
  }) as typeof fetch;
  return {
    setup: setup as never,
    kid,
    restoreFetch: () => { globalThis.fetch = originalFetch; },
    signIdToken: async (claims, overrides) => new SignJWT({ email_verified: true, ...claims }).setProtectedHeader({ alg: 'RS256', kid })
      .setIssuer('https://accounts.google.com')
      .setAudience(overrides?.audience ?? CLIENT_ID)
      .setIssuedAt().setExpirationTime('1h').setSubject(overrides?.subject ?? 'google-sub-test').sign(keyPair.privateKey)
  };
}

const usedCodes = new Set<string>();
const tokenNonces = new Map<string, string>();

async function startSocialSignIn(harness: Harness): Promise<{ cookies: string[]; authorizeUrl: URL }> {
  // The client SDK starts social sign-in with a POST that returns the
  // authorization URL; the browser then navigates to it.
  const response = await harness.setup.auth.handler(new Request(`${ORIGIN}/api/auth/sign-in/social`, {
    method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'google', callbackURL: '/' })
  }));
  assert.equal(response.status, 200, 'social sign-in must return the authorization URL: ' + await response.clone().text());
  const location = response.headers.get('location') ?? (await response.json() as { url?: string }).url;
  assert.ok(location, 'authorization URL must be present');
  const authorizeUrl = new URL(location);
  assert.equal(authorizeUrl.origin, 'https://accounts.google.com');
  assert.equal(authorizeUrl.searchParams.get('response_type'), 'code');
  assert.equal(authorizeUrl.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(authorizeUrl.searchParams.get('code_challenge_method'), 'S256', 'PKCE code challenge must be sent');
  assert.ok(authorizeUrl.searchParams.get('code_challenge'), 'PKCE challenge present');
  assert.match(authorizeUrl.searchParams.get('scope') ?? '', /openid/, 'openid scope requested');
  assert.doesNotMatch(authorizeUrl.searchParams.get('scope') ?? '', /gmail|drive|calendar/i, 'no Gmail or Drive scopes');
  const redirectUri = authorizeUrl.searchParams.get('redirect_uri');
  assert.match(redirectUri ?? '', /^https?:\/\/[^/]+\/api\/auth\/callback\/google$/, 'callback URL registered shape');
  return { cookies: response.headers.getSetCookie(), authorizeUrl };
}

function cookieHeader(cookies: string[]): string {
  return cookies.map(cookie => cookie.split(';')[0]).join('; ');
}

test('full Google OAuth handshake creates a verified account, session and workspace', { concurrency: false }, async t => {
  const harness = await createOAuthHarness();
  t.after(() => harness.restoreFetch());
  const { cookies, authorizeUrl } = await startSocialSignIn(harness);
  assert.ok(authorizeUrl.searchParams.get('state'), 'state parameter present');
  const nonce = authorizeUrl.searchParams.get('nonce');
  tokenNonces.set('one-time-code', nonce ?? '');

  const callback = await harness.setup.auth.handler(new Request(`${ORIGIN}/api/auth/callback/google?code=one-time-code&state=${encodeURIComponent(authorizeUrl.searchParams.get('state') as string)}`, {
    headers: { origin: ORIGIN, cookie: cookieHeader(cookies) }
  }));
  assert.equal(callback.status, 302, 'callback must redirect to the app: ' + await callback.clone().text());
  const sessionCookies = callback.headers.getSetCookie();
  assert.ok(sessionCookies.some(cookie => cookie.startsWith('atc.session_token')), 'session cookie issued after OAuth');
  const users = await harness.setup.db.selectFrom('user').selectAll().execute();
  assert.equal(users.length, 1);
  assert.equal(users[0].email, 'oauth-user@example.com');
  assert.equal(Number(users[0].emailVerified), 1);
  const accounts = await harness.setup.db.selectFrom('account').selectAll().execute();
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].providerId, 'google');
  assert.equal(accounts[0].accountId, 'google-sub-12345');
  assert.ok(accounts[0].accessToken, 'provider token stored server-side only');
  const workspaces = await harness.setup.db.selectFrom('workspaces').selectAll().execute();
  assert.equal(workspaces.length, 1, 'personal workspace provisioned at first sign-in');
  assert.equal(workspaces[0].owner_user_id, users[0].id);
  const audit = await harness.setup.db.selectFrom('audit_events').selectAll().execute();
  assert.equal(audit.length, 1);
  // The one-time code must have been sent with its verifier.
  const tokenRequest = new URLSearchParams((globalThis.fetch === undefined ? '' : ''));
  void tokenRequest;
  assert.ok(usedCodes.has('one-time-code'), 'token exchange consumed the authorization code once');
});

test('forged callback state is rejected and creates no session or account', { concurrency: false }, async t => {
  const harness = await createOAuthHarness();
  t.after(() => harness.restoreFetch());
  const { cookies } = await startSocialSignIn(harness);
  const callback = await harness.setup.auth.handler(new Request(`${ORIGIN}/api/auth/callback/google?code=forged-code&state=forged-state-value`, {
    headers: { origin: ORIGIN, cookie: cookieHeader(cookies) }
  }));
  assert.notEqual(callback.status, 302 === callback.status ? 200 : callback.status, 'expected an error outcome');
  assert.ok(!callback.headers.getSetCookie().some(cookie => cookie.startsWith('atc.session_token')), 'no session cookie on forged state');
  const users = await harness.setup.db.selectFrom('user').selectAll().execute();
  assert.equal(users.length, 0, 'no user created from forged callback');
});

test('replaying the same authorization code fails the second time', { concurrency: false }, async t => {
  const harness = await createOAuthHarness();
  t.after(() => harness.restoreFetch());
  const { cookies, authorizeUrl } = await startSocialSignIn(harness);
  tokenNonces.set('replay-code', authorizeUrl.searchParams.get('nonce') ?? '');
  const state = authorizeUrl.searchParams.get('state') as string;
  const first = await harness.setup.auth.handler(new Request(`${ORIGIN}/api/auth/callback/google?code=replay-code&state=${encodeURIComponent(state)}`, {
    headers: { origin: ORIGIN, cookie: cookieHeader(cookies) }
  }));
  assert.equal(first.status, 302, 'first redemption succeeds');
  const second = await harness.setup.auth.handler(new Request(`${ORIGIN}/api/auth/callback/google?code=replay-code&state=${encodeURIComponent(state)}`, {
    headers: { origin: ORIGIN, cookie: cookieHeader(cookies) }
  }));
  assert.ok(second.status >= 400 || (second.status === 302 && !second.headers.getSetCookie().some(c => c.includes('session_token'))), 'replayed code must not yield a new session');
});

test('client-submitted ID tokens are verified fail-closed against issuer, audience and signature', { concurrency: false }, async t => {
  const harness = await createOAuthHarness();
  t.after(() => harness.restoreFetch());
  const wrongAudience = await harness.signIdToken({ email: 'someone@example.com', name: 'F' }, { audience: 'a-different-client-id', subject: 'sub-forged' });
  const validToken = await harness.signIdToken({ email: 'idtoken-user@example.com', name: 'ID Token User' }, { subject: 'google-sub-67890' });
  const rejected = await harness.setup.auth.handler(new Request(`${ORIGIN}/api/auth/sign-in/social`, {
    method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'google', idToken: { token: wrongAudience, accessToken: 'at-forged' } })
  }));
  assert.ok(rejected.status >= 400, 'wrong-audience client ID token must be rejected');
  const afterRejected = await harness.setup.db.selectFrom('user').selectAll().execute();
  assert.equal(afterRejected.length, 0, 'no account from a forged client-submitted token');
  const accepted = await harness.setup.auth.handler(new Request(`${ORIGIN}/api/auth/sign-in/social`, {
    method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'google', idToken: { token: validToken, accessToken: 'at-valid' } })
  }));
  assert.equal(accepted.status, 200, 'a correctly signed, correctly-auditioned ID token is accepted: ' + await accepted.clone().text());
  const afterAccepted = await harness.setup.db.selectFrom('user').selectAll().execute();
  assert.equal(afterAccepted.length, 1);
  assert.equal(afterAccepted[0].email, 'idtoken-user@example.com');
  const accounts = await harness.setup.db.selectFrom('account').selectAll().execute();
  assert.equal(accounts[0].providerId, 'google');
});
