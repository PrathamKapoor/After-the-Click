import type { Auth } from 'better-auth';
import { WorkspaceError, appendAudit, createContract, createInvestigation, createProject, deleteAccount, exportUserData, getInvestigation, listAuditEvents, listContracts, listInvestigations, listProjects, userOverview, type AuthenticatedRequest } from './workspace.ts';
import { importSourceSnapshot, importRepositorySnapshot, latestSourceSnapshot, type ImportedSnapshot } from './source-intel.ts';
import type { AuthSetup } from './auth.ts';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

export function jsonResponse(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof WorkspaceError) {
    return jsonResponse(error.status, { error: error.code, message: error.message });
  }
  return jsonResponse(500, { error: 'internal', message: 'Unexpected workspace error' });
}

export async function resolveSession(setup: AuthAvailableSetup, request: Request): Promise<AuthenticatedRequest | null> {
  const session = await setup.auth.api.getSession({ headers: request.headers });
  if (!session || !session.user) return null;
  return {
    user: {
      id: String(session.user.id),
      name: session.user.name ?? undefined,
      email: session.user.email ?? undefined,
      image: session.user.image ?? null
    },
    session: { id: String(session.session.id), expiresAt: session.session.expiresAt }
  };
}

type AuthAvailableSetup = Extract<AuthSetup, { available: true }>;

const BODY_LIMIT = 65536;
const SOURCE_BODY_LIMIT = 5 * 1024 * 1024;

async function readJsonBody(request: Request, limit: number = BODY_LIMIT): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > limit) throw new WorkspaceError('invalid-input', 'Body too large', 413);
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* fall through to a validation error */ }
  throw new WorkspaceError('invalid-input', 'Expected a JSON object body', 400);
}

async function readOptionalJsonBody(request: Request): Promise<Record<string, unknown>> {
  if (request.method === 'GET' || request.headers.get('content-length') === '0') return {};
  if (!request.headers.get('content-type')?.includes('application/json')) return {};
  return readJsonBody(request);
}

const SEGMENTS = /^\/api\/workspace\/(?<first>[a-z-]+)(?:\/(?<second>[a-z0-9-]+)(?:\/(?<third>[a-z-]+))?(?:\/(?<fourth>[a-z0-9-]+))?)?\/?$/;

// Defence in depth beyond SameSite=Lax cookies: state-changing requests that
// carry an Origin header must match the serving host. Absent Origin (curl,
// same-origin fetch on some browsers) is allowed; cookies still gate access.
export function originMatchesHost(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const host = new URL(request.url).host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function handleWorkspaceRequest(setup: AuthAvailableSetup, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !originMatchesHost(request)) {
    return jsonResponse(403, { error: 'origin-mismatch', message: 'Cross-site workspace mutations are rejected.' });
  }
  if (path === '/api/workspace/overview' && method === 'GET') {
    return withSession(setup, request, async actor => jsonResponse(200, await userOverview(setup.db, actor)));
  }
  if (path === '/api/workspace/export' && method === 'GET') {
    return withSession(setup, request, async actor => {
      const data = await exportUserData(setup.db, actor);
      return new Response(JSON.stringify(data, null, 2), {
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'content-disposition': 'attachment; filename="after-the-click-workspace-export.json"'
        }
      });
    });
  }
  if (path === '/api/workspace/account' && method === 'DELETE') {
    return withSession(setup, request, async actor => {
      const signOut = await setup.auth.api.signOut({ headers: request.headers, asResponse: true });
      const result = await deleteAccount(setup.db, actor);
      const headers: Record<string, string> = {};
      for (const [key, value] of signOut.headers) {
        if (key.toLowerCase() === 'set-cookie') headers[key] = value;
      }
      return jsonResponse(200, result, headers);
    });
  }
  const match = SEGMENTS.exec(path);
  if (!match || !match.groups) return errorResponse(new WorkspaceError('not-found', 'Unknown workspace route', 404));
  const first = match.groups.first;
  const second = match.groups.second;
  const third = match.groups.third;
  const fourth = match.groups.fourth;

  if (first === 'workspaces' && second) {
    if (third === 'projects' && !fourth) {
      if (method === 'GET') return withSession(setup, request, actor => listProjects(setup.db, actor, second).then(data => jsonResponse(200, { projects: data })));
      if (method === 'POST') return withSession(setup, request, async actor => jsonResponse(201, await createProject(setup.db, actor, second, (await readJsonBody(request)).name)));
    }
    if (third === 'audit' && !fourth && method === 'GET') {
      return withSession(setup, request, actor => listAuditEvents(setup.db, actor, second).then(data => jsonResponse(200, { events: data })));
    }
  }

  if (first === 'projects' && second) {
    if (!third && method === 'GET') {
      // The workspace id is part of the resource path; authorization happens
      // inside listProjects through the membership check.
      return withSession(setup, request, actor => listProjects(setup.db, actor, second).then(data => jsonResponse(200, { projects: data })));
    }
    if (third === 'source' && !fourth) {
      if (method === 'GET') return withSession(setup, request, actor => latestSourceSnapshot(setup.db, actor, second).then(data => jsonResponse(200, data ?? { snapshot: null })));
      if (method === 'POST') return withSession(setup, request, async actor => jsonResponse(201, await importSourceSnapshot(setup.db, actor, second, await readJsonBody(request, SOURCE_BODY_LIMIT))));
    }
    if (third === 'repository' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => jsonResponse(201, await importRepositorySnapshot(setup.db, actor, second, await readJsonBody(request, BODY_LIMIT), () => process.env.GITHUB_TOKEN)));
    }
    if (third === 'contracts' && !fourth) {
      if (method === 'GET') return withSession(setup, request, actor => listContracts(setup.db, actor, second).then(data => jsonResponse(200, { contracts: data })));
      if (method === 'POST') return withSession(setup, request, async actor => jsonResponse(201, await createContract(setup.db, actor, second, await readJsonBody(request))));
    }
    if (third === 'investigations' && !fourth) {
      if (method === 'GET') return withSession(setup, request, actor => listInvestigations(setup.db, actor, second).then(data => jsonResponse(200, { investigations: data })));
      if (method === 'POST') return withSession(setup, request, async actor => jsonResponse(201, await createInvestigation(setup.db, actor, second, (await readJsonBody(request)).objective)));
    }
    if (third === 'investigations' && fourth && method === 'GET') {
      return withSession(setup, request, actor => getInvestigation(setup.db, actor, second, fourth).then(data => jsonResponse(200, data)));
    }
  }

  return errorResponse(new WorkspaceError('not-found', 'Unknown workspace route', 404));
}


async function withSession(setup: AuthAvailableSetup, request: Request, handler: (actor: AuthenticatedRequest) => Promise<Response>): Promise<Response> {
  const actor = await resolveSession(setup, request);
  if (!actor) return jsonResponse(401, { error: 'unauthenticated', message: 'Sign in to access private workspace data.' });
  try {
    return await handler(actor);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleAuthRequest(setup: AuthSetup, request: Request): Promise<Response> {
  if (!setup.available) {
    return jsonResponse(503, { error: 'auth-not-configured', message: setup.reason });
  }
  try {
    return await setup.auth.handler(request);
  } catch (error) {
    if (error instanceof Error && error.message.includes('not configured')) {
      return jsonResponse(503, { error: 'auth-not-configured', message: 'Authentication is not configured on this deployment.' });
    }
    return jsonResponse(500, { error: 'internal', message: 'Unexpected authentication error' });
  }
}