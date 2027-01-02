import type { Auth } from 'better-auth';
import { WorkspaceError, appendAudit, createContract, createInvestigation, createProject, deleteAccount, exportUserData, getInvestigation, listAuditEvents, listContracts, listInvestigations, listProjects, userOverview, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';
import { importSourceSnapshot, importRepositorySnapshot, latestSourceSnapshot, listSourceSnapshots, type ImportedSnapshot } from './source-intel.ts';
import { createMapping, listMappings, reviewMapping, createJob, cancelJob, getJob, listEvidence, withdrawEvidence, registerRunner, revokeRunner, authenticateRunner, leaseNextJob, heartbeatJob, completeJob, COLLECTOR_REGISTRY, createExecutionBinding, listExecutionBindings } from './execution.ts';
import { proposeObligations, listObligations, reviewObligation } from './obligations.ts';
import { guidanceRegistry, compareProjectSnapshots } from './registry.ts';
import { planInvestigation, advanceInvestigation, cancelInvestigation, getInvestigationDetail, listInvestigationsExt, exportInvestigationReport } from './investigation.ts';
import type { AuthSetup } from './auth.ts';
import { advanceRepair, listRepairs, repairPreflight, startRepair } from './repair-verification.ts';
import {getCancellationReceipt,approveCancellationReconciliation,getApprovedReconciliation,recordCancellationReconciliation} from './cancellation-reconciliation.ts';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control':'no-store', 'x-content-type-options':'nosniff' };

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

export async function readJsonBody(request: Request, limit: number = BODY_LIMIT): Promise<Record<string, unknown>> {
  const announced=request.headers.get('content-length');
  if(announced!==null&&(!/^\d+$/.test(announced)||Number(announced)>limit))
    throw new WorkspaceError('invalid-input','Body too large',413);
  if(!request.body) throw new WorkspaceError('invalid-input','Expected a JSON object body',400);
  const reader=request.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(5000)]);
  const interrupt=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',interrupt,{once:true});
  try {
    let size=0,text='';
    if(signal.aborted) throw new WorkspaceError('invalid-input','Body interrupted',408);
    for(;;) {
      const {done,value}=await reader.read();
      if(signal.aborted) throw new WorkspaceError('invalid-input','Body interrupted',408);
      if(done) break;
      size+=value.byteLength;
      if(size>limit) {interrupt();throw new WorkspaceError('invalid-input','Body too large',413);}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    const parsed:unknown=JSON.parse(text);
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)) return parsed as Record<string,unknown>;
  } catch(error) {
    if(error instanceof WorkspaceError) throw error;
  } finally {
    signal.removeEventListener('abort',interrupt);
    reader.releaseLock();
  }
  throw new WorkspaceError('invalid-input','Expected a JSON object body',400);
}

async function readOptionalJsonBody(request: Request): Promise<Record<string, unknown>> {
  if (request.method === 'GET' || request.headers.get('content-length') === '0') return {};
  if (!request.headers.get('content-type')?.includes('application/json')) return {};
  return readJsonBody(request);
}

const SEGMENTS = /^\/api\/workspace\/(?<first>[a-z-]+)(?:\/(?<second>[a-z0-9-]+)(?:\/(?<third>[a-z-]+))?(?:\/(?<fourth>[a-z0-9-]+))?(?:\/(?<leaf>[a-z-]+))?)?\/?$/;

// Defence in depth beyond SameSite=Lax cookies: state-changing requests that
// carry an Origin header must match the exact serving origin. Absent Origin (curl,
// same-origin fetch on some browsers) is allowed; cookies still gate access.
export function originMatchesHost(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site')==='cross-site') return false;
  if (!origin) return true;
  try {
    return origin === new URL(origin).origin && origin === new URL(request.url).origin;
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

  // Local-operator-only read-only analysis. A browser may never choose a
  // filesystem path or use this endpoint in a shared hosted deployment.
  if (path === '/api/workspace/release-impact' && method === 'POST') {
    return withSession(setup, request, async actor => {
      const repo=process.env.ATC_IMPACT_REPO, owner=process.env.ATC_IMPACT_USER_ID;
      if (!repo || !owner || process.env.VERCEL || process.env.VERCEL_ENV || !['localhost','127.0.0.1','[::1]'].includes(url.hostname))
        throw new WorkspaceError('not-configured','Local impact analysis requires an explicitly configured repository and operator account. Import a local CLI report instead.',503);
      if (actor.user.id!==owner) throw new WorkspaceError('forbidden','Only the configured local operator may inspect the repository.',403);
      const body=await readJsonBody(request);
      if (typeof body.baseRevision!=='string'||typeof body.candidateRevision!=='string'||!Array.isArray(body.obligations)||
          !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(body.baseRevision)||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(body.candidateRevision)||
          Object.keys(body).some(key=>!['baseRevision','candidateRevision','obligations','mode','selectedIds','candidateObligations'].includes(key)))
        throw new WorkspaceError('invalid-input','Use exact commit hashes, reviewed obligations and optional selection fields.',400);
      if (body.mode!==undefined&&!['full','impact','selected'].includes(String(body.mode))||
          body.selectedIds!==undefined&&(!Array.isArray(body.selectedIds)||!body.selectedIds.every(id=>typeof id==='string'))||
          body.candidateObligations!==undefined&&!Array.isArray(body.candidateObligations))
        throw new WorkspaceError('invalid-input','Invalid impact selection.',400);
      try {
        const {compareGitRevisions}=await import('./release-impact.ts');
        return jsonResponse(200,compareGitRevisions(repo,body.baseRevision,body.candidateRevision,body.obligations as never,{mode:body.mode as never,selectedIds:body.selectedIds as never,candidateObligations:body.candidateObligations as never}));
      } catch {
        // Keep host paths and internal Git diagnostics private.
        throw new WorkspaceError('invalid-input','Unable to analyze the reviewed revision pair with the configured local repository.',400);
      }
    });
  }

  // Phase 5 · runner data plane: Bearer runner credentials, never sessions.
  if (path.startsWith('/api/runner/')) {
    return handleRunnerRequest(setup, request);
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
      const headers = new Headers(JSON_HEADERS);
      const cookies = typeof signOut.headers.getSetCookie === 'function'
        ? signOut.headers.getSetCookie()
        : [];
      if (cookies.length > 0) {
        for (const cookie of cookies) headers.append('set-cookie', cookie);
      } else {
        for (const [key, value] of signOut.headers) {
          if (key.toLowerCase() === 'set-cookie') headers.append(key, value);
        }
      }
      return new Response(JSON.stringify(result), { status: 200, headers });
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
    if (third === 'snapshots' && !fourth && method === 'GET') {
      return withSession(setup, request, actor => listSourceSnapshots(setup.db, actor, second).then(data => jsonResponse(200, { snapshots: data })));
    }
    if (third === 'repository' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => jsonResponse(201, await importRepositorySnapshot(setup.db, actor, second, await readJsonBody(request, BODY_LIMIT), undefined)));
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
    if (third === 'runners' && !fourth && method === 'GET') {
      return withSession(setup, request, async actor => {
        await requireProjectMembership(setup.db, actor.user.id, second);
        const records = await setup.db.selectFrom('runner_registrations').where('project_id','=',second)
          .select(['id','status','expires_at','last_seen_at','capabilities']).orderBy('created_at','desc').limit(50).execute();
        const allowed = new Set(['node','python','sqlite','postgres','http','events','otel','local','docker','container','container-required','sequential-retry','double-click','concurrent-retries','normal-success']);
        return jsonResponse(200, {runners:records.map(record => {
          let capabilities:string[]=[];
          try {const parsed:unknown=JSON.parse(record.capabilities);if(Array.isArray(parsed)) capabilities=[...new Set(parsed.filter((v):v is string=>typeof v==='string'&&allowed.has(v)))];} catch {}
          return {runnerId:record.id,status:record.status==='active'&&Date.parse(record.expires_at)<=Date.now()?'expired':record.status,
            expiresAt:record.expires_at,lastSeenAt:record.last_seen_at,capabilities};
        })});
      });
    }
    if (third === 'runners' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => jsonResponse(201, await registerRunner(setup.db, actor, second, (await readJsonBody(request)).capabilities)));
    }
    if (third === 'runners' && fourth && method === 'DELETE') {
      return withSession(setup, request, async actor => {
        await revokeRunner(setup.db, actor, second, fourth);
        return jsonResponse(200, { revoked: true });
      });
    }
    // Build 19 · application-bound execution bindings.
    if (third === 'bindings' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => jsonResponse(201, await createExecutionBinding(setup.db, actor, second, await readJsonBody(request) as never)));
    }
    if (third === 'bindings' && !fourth && method === 'GET') {
      return withSession(setup, request, actor => listExecutionBindings(setup.db, actor, second).then(data => jsonResponse(200, { bindings: data })));
    }
    // Phase 4 · execution mappings (maps + review lifecycle).
    if (third === 'mappings' && !fourth) {
      if (method === 'GET') return withSession(setup, request, actor => listMappings(setup.db, actor, second).then(data => jsonResponse(200, { mappings: data })));
      if (method === 'POST') return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        const snapshotId = typeof body.snapshotId === 'string' ? body.snapshotId : '';
        return jsonResponse(201, await createMapping(setup.db, actor, second, snapshotId, body as never));
      });
    }
    if (third === 'mappings' && fourth && method === 'POST') {
      return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        const decision = body.decision;
        if (decision !== 'confirmed' && decision !== 'rejected') throw new WorkspaceError('invalid-input', 'Explicit mapping decision required: confirmed or rejected.', 400);
        return jsonResponse(200, await reviewMapping(setup.db, actor, second, fourth, decision));
      });
    }
    // Phase 5 · execution jobs.
    if (third === 'jobs' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        const kind = body.kind === 'comparison' || body.kind === 'collect_only' ? body.kind : 'scenario';
        return jsonResponse(201, await createJob(setup.db, actor, second, body.manifest, kind, typeof body.bindingId === 'string' ? body.bindingId : undefined));
      });
    }
    // Phase 6 · evidence for a job must match before the generic job view.
    if (third === 'jobs' && fourth && fifthSegment(path) === 'evidence') {
      const jobId = fourth;
      if (method === 'GET') return withSession(setup, request, actor => listEvidence(setup.db, actor, second, jobId).then(data => jsonResponse(200, { evidence: data })));
      if (method === 'POST') return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        const evidenceId = typeof body.evidenceId === 'string' ? body.evidenceId : '';
        return jsonResponse(200, await withdrawEvidence(setup.db, actor, second, jobId, evidenceId, String(body.reason ?? '')));
      });
    }
    if (third === 'jobs' && fourth && !fifthSegment(path) && method === 'GET') {
      return withSession(setup, request, actor => getJob(setup.db, actor, second, fourth).then(data => jsonResponse(200, data)));
    }
    if (third === 'jobs' && fourth && !fifthSegment(path) && method === 'DELETE') {
      return withSession(setup, request, actor => cancelJob(setup.db, actor, second, fourth).then(data => jsonResponse(200, data)));
    }
    // Build 30 · guidance registry + release comparison.
    if (third === 'guidance' && !fourth && method === 'GET') {
      return withSession(setup, request, actor => guidanceRegistry(setup.db, actor, second).then(data => jsonResponse(200, { guidance: data })));
    }
    if (third === 'comparison' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        return jsonResponse(200, await compareProjectSnapshots(setup.db, actor, second, String(body.referenceSnapshotId ?? ''), String(body.candidateSnapshotId ?? '')));
      });
    }
    // Campaign · obligations.
    if (third === 'obligations' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        return jsonResponse(201, await proposeObligations(setup.db, actor, second, String(body.snapshotId ?? '')));
      });
    }
    if (third === 'obligations' && !fourth && method === 'GET') {
      return withSession(setup, request, actor => listObligations(setup.db, actor, second).then(data => jsonResponse(200, { obligations: data })));
    }
    if (third === 'obligations' && fourth && method === 'POST') {
      return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        const decision = body.decision;
        if (decision !== 'approved' && decision !== 'superseded') throw new WorkspaceError('invalid-input', 'Explicit obligation decision required: approved or superseded.', 400);
        return jsonResponse(200, await reviewObligation(setup.db, actor, second, fourth, decision));
      });
    }
    // Campaign · investigations (new engine under /investigation-runs; the
    // legacy objective-only recorder stays on /investigations).
    if (third === 'investigation-runs' && !fourth && method === 'POST') {
      return withSession(setup, request, async actor => {
        const body = await readJsonBody(request);
        return jsonResponse(201, await planInvestigation(setup.db, actor, second, String(body.obligationId ?? ''), Number(body.budgetCents ?? 100)));
      });
    }
    if (third === 'investigation-runs' && !fourth && method === 'GET') {
      return withSession(setup, request, actor => listInvestigationsExt(setup.db, actor, second).then(data => jsonResponse(200, { investigations: data })));
    }
    if(third==='investigation-runs'&&fourth&&fifthSegment(path)==='cancellation-receipt'&&method==='GET'){
      return withSession(setup,request,actor=>getCancellationReceipt(setup.db,actor,second,fourth).then(data=>jsonResponse(200,data)));
    }
    if(third==='investigation-runs'&&fourth&&fifthSegment(path)==='reconciliation'&&method==='POST'){
      return withSession(setup,request,async actor=>jsonResponse(201,await approveCancellationReconciliation(setup.db,actor,second,fourth,await readJsonBody(request))));
    }
    if (third === 'investigation-runs' && fourth && fifthSegment(path) === 'verify-fix') {
      if (method === 'GET') return withSession(setup,request,async actor=>{
        const preflight = new URL(request.url).searchParams.get('preflight') === '1';
        return jsonResponse(200, preflight ? await repairPreflight(setup.db,actor,second,fourth) :
          { verifications:await listRepairs(setup.db,actor,second,fourth) });
      });
      if (method === 'POST') return withSession(setup,request,async actor=>{
        const input=await readJsonBody(request);
        if (typeof input.snapshot !== 'string') throw new WorkspaceError('invalid-input','Select a candidate snapshot.',400);
        if (input.action === 'advance') return jsonResponse(200,await advanceRepair(setup.db,actor,second,fourth,input.snapshot));
        if (input.action !== 'start' || typeof input.binding !== 'string')
          throw new WorkspaceError('invalid-input','Run and confirm repair preflight.',400);
        return jsonResponse(200,await startRepair(setup.db,actor,second,fourth,input.snapshot,input.binding));
      });
    }
    // The report and advance routes must match before the generic detail view.
    if (third === 'investigation-runs' && fourth && fifthSegment(path) === 'report' && method === 'GET') {
      const redacted = new URL(request.url).searchParams.get('redacted') === '1';
      return withSession(setup, request, actor => exportInvestigationReport(setup.db, actor, second, fourth, redacted).then(data => jsonResponse(200, data)));
    }
    if (third === 'investigation-runs' && fourth && !fifthSegment(path) && method === 'GET') {
      return withSession(setup, request, actor => getInvestigationDetail(setup.db, actor, second, fourth).then(data => jsonResponse(200, data)));
    }
    if (third === 'investigation-runs' && fourth && fifthSegment(path) === 'advance' && method === 'POST') {
      return withSession(setup, request, actor => advanceInvestigation(setup.db, actor, second, fourth).then(data => jsonResponse(200, data)));
    }
    if (third === 'investigation-runs' && fourth && !fifthSegment(path) && method === 'DELETE') {
      return withSession(setup, request, actor => cancelInvestigation(setup.db, actor, second, fourth).then(data => jsonResponse(200, data)));
    }
    // Phase 6 · collector catalogue.
    if (third === 'collectors' && !fourth && method === 'GET') {
      return withSession(setup, request, async actor => {
        void actor;
        return jsonResponse(200, { collectors: COLLECTOR_REGISTRY });
      });
    }
  }

  return errorResponse(new WorkspaceError('not-found', 'Unknown workspace route', 404));
}

function fifthSegment(pathname: string): string | undefined {
  // /api/workspace/projects/:id/jobs/:jobId/<leaf> → index 6.
  const parts = pathname.split('/').filter(Boolean);
  return parts.length >= 7 ? parts[6] : undefined;
}

// Phase 5 · runner data plane handlers (Bearer runner credentials only).
export async function handleRunnerRequest(setup: AuthAvailableSetup, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    const identity = await authenticateRunner(setup.db, request.headers.get('authorization'));
    const recon=/^\/api\/runner\/reconciliations\/([a-z0-9-]+)(\/receipt)?$/.exec(path);
    if(recon&&!recon[2]&&request.method==='GET')return jsonResponse(200,await getApprovedReconciliation(setup.db,identity,recon[1]));
    if(recon&&recon[2]&&request.method==='POST')return jsonResponse(200,await recordCancellationReconciliation(setup.db,identity,recon[1],await readJsonBody(request,SOURCE_BODY_LIMIT)));

    if (path === '/api/runner/poll' && request.method === 'POST') {
      const body = await readOptionalJsonBody(request) as { progress?: { jobId?: string; leaseId?: string } };
      if (body?.progress?.jobId) {
        if(typeof body.progress.leaseId !== 'string') throw new WorkspaceError('invalid-input','leaseId required',400);
        const heartbeat = await heartbeatJob(setup.db, identity, body.progress.jobId, body.progress.leaseId);
        return jsonResponse(200, { lease: null, status: heartbeat.status });
      }
      const lease = await leaseNextJob(setup.db, identity);
      return jsonResponse(200, { lease });
    }
    const completeMatch = /^\/api\/runner\/jobs\/([a-z0-9-]+)\/complete$/.exec(path);
    if (completeMatch && request.method === 'POST') {
      const body = await readJsonBody(request, SOURCE_BODY_LIMIT);
      const outcome = {
        ok: body.ok === true,
        result: body.result,
        failure: typeof body.failure === 'string' ? body.failure : undefined,
        evidence: Array.isArray(body.evidence) ? body.evidence : []
      };
      if(typeof body.leaseId !== 'string') throw new WorkspaceError('invalid-input','leaseId required',400);
      const accepted = await completeJob(setup.db, identity, completeMatch[1], body.leaseId, outcome);
      return jsonResponse(200, accepted);
    }
    return jsonResponse(404, { error: 'not-found', message: 'Unknown runner route' });
  } catch (error) {
    return errorResponse(error);
  }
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