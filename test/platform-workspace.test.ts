import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleWorkspaceRequest, resolveSession } from '../src/platform/workspace-http.ts';
import type { AuthSetup } from '../src/platform/auth.ts';

const ORIGIN = 'http://localhost:4174';
const PASSWORD = 'Str0ngPass!x';

type Available = Extract<AuthSetup, { available: true }>;

interface User {
  setup: Available;
  cookies: string;
  email: string;
  userId: string;
}

async function createSignedUpUser(tag: string): Promise<User> {
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://workspace-test',
      googleClientId: 'test-client-id',
      googleClientSecret: 'test-client-secret',
      authSecret: 'test-secret-for-unit-tests-only',
      allowTestPasswordAuth: true,
      rateLimitEnabled: false,
      publicOrigin: ORIGIN
    },
    databaseConfig: { sqliteFile: ':memory:' }
  }) as Extract<AuthSetup, { available: true }>;
  await initializeAuthStorage(setup);
  const email = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const response = await setup.auth.handler(new Request(ORIGIN + '/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD, name: 'User ' + tag })
  }));
  assert.equal(response.status, 200, 'sign-up must succeed');
  const cookies = response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
  const session = await resolveSession(setup, new Request(ORIGIN + '/', { headers: { cookie: cookies } }));
  assert.ok(session, 'session must resolve after sign-up');
  return { setup, cookies, email, userId: session.user.id };
}

function authed(user: User, path: string, init?: { method?: string; body?: unknown }): Request {
  return new Request(ORIGIN + path, {
    method: init?.method ?? 'GET',
    headers: { 'content-type': 'application/json', cookie: user.cookies },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body)
  });
}

test('workspace routes reject unauthenticated requests', async () => {
  const user = await createSignedUpUser('gatekeeper');
  const anonymous = new Request(ORIGIN + '/api/workspace/overview');
  const response = await handleWorkspaceRequest(user.setup, anonymous);
  assert.equal(response.status, 401);
  const body = await response.json() as { error: string };
  assert.equal(body.error, 'unauthenticated');
});

test('cross-site mutations with a mismatched Origin are rejected', async () => {
  const user = await createSignedUpUser('csrf');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const forged = new Request(ORIGIN + `/api/workspace/workspaces/${workspaceId}/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: user.cookies, origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'CSRF project' })
  });
  const response = await handleWorkspaceRequest(user.setup, forged);
  assert.equal(response.status, 403);
  const body = await response.json() as { error: string };
  assert.equal(body.error, 'origin-mismatch');
});

test('a user can create a project and list only their own workspace projects', async () => {
  const alice = await createSignedUpUser('alice');
  const bob = await createSignedUpUser('bob');
  const overviewResponse = await handleWorkspaceRequest(alice.setup, authed(alice, '/api/workspace/overview'));
  assert.equal(overviewResponse.status, 200);
  const overview = await overviewResponse.json() as { user: { id: string }; workspaces: { id: string; kind: string; role: string }[] };
  assert.equal(overview.user.id, alice.userId);
  assert.equal(overview.workspaces.length, 1);
  assert.equal(overview.workspaces[0].kind, 'personal');
  assert.equal(overview.workspaces[0].role, 'owner');
  const workspaceId = overview.workspaces[0].id;
  const create = await handleWorkspaceRequest(alice.setup, authed(alice, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Workshop regression checks' } }));
  assert.equal(create.status, 201);
  const { id: projectId } = await create.json() as { id: string };

  const aliceList = await handleWorkspaceRequest(alice.setup, authed(alice, `/api/workspace/workspaces/${workspaceId}/projects`));
  assert.equal(aliceList.status, 200);
  assert.equal(((await aliceList.json()) as { projects: unknown[] }).projects.length, 1);

  // Bob addresses the same project id directly: membership check must deny.
  const bobProject = await handleWorkspaceRequest(bob.setup, authed(bob, `/api/workspace/workspaces/${workspaceId}/projects`));
  assert.equal(bobProject.status, 404, 'cross-user workspace access must be a 404, not a listing');

  const bobContract = await handleWorkspaceRequest(bob.setup, authed(bob, `/api/workspace/projects/${projectId}/contracts`, {
    method: 'POST', body: { title: 'Injected', promiseText: 'Injected promise' }
  }));
  assert.equal(bobContract.status, 404, 'cross-user contract write must be denied');

  const bobAudit = await handleWorkspaceRequest(bob.setup, authed(bob, `/api/workspace/workspaces/${workspaceId}/audit`));
  assert.equal(bobAudit.status, 404, 'cross-user audit read must be denied');

  const bobProjectGet = await handleWorkspaceRequest(bob.setup, authed(bob, `/api/workspace/projects/${projectId}`));
  assert.equal(bobProjectGet.status, 404, 'cross-user project read must be denied');
});

test('contract and investigation lifecycle records store digests, states and audit events', async () => {
  const user = await createSignedUpUser('author');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Cooked' } }))).json() as { id: string };

  const contract = await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/contracts`, {
    method: 'POST',
    body: { title: 'At most one ticket', promiseText: 'Please try again — at most one ticket is created per request.', payload: { clause: 'at-most-one', effect: 'ticket' } }
  }));
  assert.equal(contract.status, 201);
  const contractList = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/contracts`))).json() as { contracts: { state: string; digest: string; promise_text: string; version: number }[] };
  assert.equal(contractList.contracts.length, 1);
  assert.equal(contractList.contracts[0].state, 'draft', 'contracts start as drafts awaiting review');
  assert.match(contractList.contracts[0].digest, /^[a-f0-9]{64}$/, 'contract digest is a SHA-256 hex string');

  const investigation = await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigations`, {
    method: 'POST', body: { objective: 'Determine whether the exam form was submitted after the timeout.' }
  }));
  assert.equal(investigation.status, 201);
  const list = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigations`))).json() as { investigations: { id: string; status: string }[] };
  assert.equal(list.investigations.length, 1);
  assert.equal(list.investigations[0].status, 'planned');
  const fetched = await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/investigations/${list.investigations[0].id}`));
  assert.equal(fetched.status, 200);

  const audit = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/audit`))).json() as { events: { action: string }[] };
  const actions = audit.events.map(event => event.action);
  assert.ok(actions.includes('workspace.created'));
  assert.ok(actions.includes('project.created'));
  assert.ok(actions.includes('contract.created'));
  assert.ok(actions.includes('investigation.created'));
});

test('invalid contract input is rejected with a validation error', async () => {
  const user = await createSignedUpUser('validator');
  const overview = await (await handleWorkspaceRequest(user.setup, authed(user, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  const project = await (await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Validation' } }))).json() as { id: string };
  const missing = await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/contracts`, { method: 'POST', body: { title: 'No promise' } }));
  assert.equal(missing.status, 400);
  const oversized = await handleWorkspaceRequest(user.setup, authed(user, `/api/workspace/projects/${project.id}/contracts`, {
    method: 'POST', body: { title: 'Oversized', promiseText: 'x'.repeat(9000) }
  }));
  assert.equal(oversized.status, 413);
  const malformed = await handleWorkspaceRequest(user.setup, new Request(ORIGIN + `/api/workspace/projects/${project.id}/contracts`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: user.cookies }, body: 'not json'
  }));
  assert.equal(malformed.status, 400);
});

test('data export returns only the requesting user\'s data', async () => {
  const alice = await createSignedUpUser('exporter');
  const bob = await createSignedUpUser('outsider');
  const overview = await (await handleWorkspaceRequest(alice.setup, authed(alice, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  await handleWorkspaceRequest(alice.setup, authed(alice, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Alice private project' } }));
  const response = await handleWorkspaceRequest(alice.setup, authed(alice, '/api/workspace/export'));
  assert.equal(response.status, 200);
  const exported = await response.json() as { user: { id: string }, projects: { name: string }[], memberships: unknown[] };
  assert.equal(exported.user.id, alice.userId);
  assert.equal(exported.projects.length, 1);
  assert.equal(exported.projects[0].name, 'Alice private project');
  const bobResponse = await handleWorkspaceRequest(bob.setup, authed(bob, '/api/workspace/export'));
  const bobExport = await bobResponse.json() as { projects: unknown[]; workspaces: unknown[] };
  assert.equal(bobExport.projects.length, 0, 'Bob cannot see Alice data in his export');
  assert.equal(bobExport.workspaces.length, 1, 'Bob sees only his own workspace');
});

test('account deletion removes the user, sessions, workspace data and revokes access', async () => {
  const alice = await createSignedUpUser('deleter');
  const overview = await (await handleWorkspaceRequest(alice.setup, authed(alice, '/api/workspace/overview'))).json() as { workspaces: { id: string }[] };
  const workspaceId = overview.workspaces[0].id;
  await handleWorkspaceRequest(alice.setup, authed(alice, `/api/workspace/workspaces/${workspaceId}/projects`, { method: 'POST', body: { name: 'Doomed project' } }));
  const deletion = await handleWorkspaceRequest(alice.setup, new Request(ORIGIN + '/api/workspace/account', { method: 'DELETE', headers: { cookie: alice.cookies } }));
  assert.equal(deletion.status, 200);
  const result = await deletion.json() as { deleted: boolean; workspacesRemoved: number };
  assert.equal(result.deleted, true);
  assert.equal(result.workspacesRemoved, 1);
  const users = await alice.setup.db.selectFrom('user').selectAll().execute();
  assert.equal(users.length, 0, 'user row removed');
  const workspaces = await alice.setup.db.selectFrom('workspaces').selectAll().execute();
  assert.equal(workspaces.length, 0, 'owned workspace cascade-removed');
  const projects = await alice.setup.db.selectFrom('projects').selectAll().execute();
  assert.equal(projects.length, 0, 'projects cascade-removed');
  const sessions = await alice.setup.db.selectFrom('session').selectAll().execute();
  assert.equal(sessions.length, 0, 'sessions removed');
  const afterDelete = await handleWorkspaceRequest(alice.setup, authed(alice, '/api/workspace/overview'));
  assert.equal(afterDelete.status, 401, 'deleted session can no longer authenticate');
});
