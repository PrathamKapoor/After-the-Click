// Phases 4–6 · execution mappings, runner control plane and evidence.
import { randomUUID, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, requireMembership, requireProjectMembership, appendAudit, type AuthenticatedRequest } from './workspace.ts';

const MAX_TEXT = 2048;
const MAX_MANIFEST_BYTES = 128 * 1024;

export type Provenance = 'static' | 'inferred' | 'observed' | 'verified' | 'unknown';

function assertText(value: unknown, field: string, maxLength: number = MAX_TEXT): string {
  if (typeof value !== 'string' || value.trim() === '') throw new WorkspaceError('invalid-input', field + ' is required', 400);
  if (value.length > maxLength) throw new WorkspaceError('invalid-input', field + ' exceeds ' + maxLength + ' characters', 413);
  return value.trim();
}

// ---------------------------------------------------------------------------
// Phase 4 · execution mapping workbench
// ---------------------------------------------------------------------------

export interface MappingInput {
  interactionId: unknown;
  userInteraction: unknown;
  frontendHandler?: unknown;
  httpRequest?: unknown;
  serverRoute?: unknown;
  serviceCall?: unknown;
  effectSite?: unknown;
  effectKind?: unknown;
  provenance?: unknown;
  sourceFile?: unknown;
  sourceLine?: unknown;
}

export async function createMapping(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, snapshotId: string, input: MappingInput): Promise<{ id: string }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer' || project.role === 'reviewer') throw new WorkspaceError('forbidden', 'Reviewers may not edit mappings', 403);
  const snapshot = await db.selectFrom('source_snapshots').where('id', '=', snapshotId).where('project_id', '=', projectId).select(['digest']).executeTakeFirst();
  if (!snapshot) throw new WorkspaceError('not-found', 'Snapshot not found for this project', 404);
  const provenance = (typeof input.provenance === 'string' && ['static', 'inferred', 'observed', 'verified', 'unknown'].includes(input.provenance) ? input.provenance : 'unknown') as Provenance;
  const now = new Date().toISOString();
  const id = 'map-' + randomUUID();
  const optional = (value: unknown, field: string): string | null => (typeof value === 'string' && value.trim() !== '' ? assertText(value, field) : null);
  await db.insertInto('execution_mappings').values({
    id, project_id: projectId, snapshot_id: snapshotId,
    interaction_id: assertText(input.interactionId, 'interactionId'),
    user_interaction: assertText(input.userInteraction, 'userInteraction'),
    frontend_handler: optional(input.frontendHandler, 'frontendHandler'),
    http_request: optional(input.httpRequest, 'httpRequest'),
    server_route: optional(input.serverRoute, 'serverRoute'),
    service_call: optional(input.serviceCall, 'serviceCall'),
    effect_site: optional(input.effectSite, 'effectSite'),
    effect_kind: optional(input.effectKind, 'effectKind'),
    provenance,
    source_file: optional(input.sourceFile, 'sourceFile'),
    source_line: typeof input.sourceLine === 'number' && Number.isInteger(input.sourceLine) ? input.sourceLine : null,
    revision_digest: snapshot.digest,
    state: 'draft', confirmed_by: null, confirmed_at: null,
    created_by: actor.user.id, created_at: now, updated_at: now
  }).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'mapping.created', id, JSON.stringify({ projectId, provenance }));
  return { id };
}

export async function listMappings(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown>[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  return (await db.selectFrom('execution_mappings')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'interaction_id', 'user_interaction', 'frontend_handler', 'http_request', 'server_route', 'service_call', 'effect_site', 'effect_kind', 'provenance', 'source_file', 'source_line', 'revision_digest', 'state', 'confirmed_by', 'confirmed_at', 'created_at', 'updated_at'])
    .limit(200)
    .execute()) as unknown as Record<string, unknown>[];
}

export async function reviewMapping(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, mappingId: string, decision: 'confirmed' | 'rejected'): Promise<Record<string, unknown>> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not review mappings', 403);
  const mapping = await db.selectFrom('execution_mappings').where('id', '=', mappingId).where('project_id', '=', projectId).select(['id', 'provenance', 'state', 'revision_digest']).executeTakeFirst();
  if (!mapping) throw new WorkspaceError('not-found', 'Mapping not found', 404);
  if (mapping.provenance !== 'inferred' && mapping.provenance !== 'static' && mapping.provenance !== 'unknown') {
    throw new WorkspaceError('invalid-input', 'Only static, inferred or unknown mappings require human review', 400);
  }
  if (decision !== 'confirmed' && decision !== 'rejected') throw new WorkspaceError('invalid-input', 'An explicit mapping review decision is required', 400);
  const now = new Date().toISOString();
  // Compare and update in one statement: a newer import must not be followed
  // by an approval for the older bytes. Conflicting timestamps abstain rather
  // than choosing a random UUID as evidence of import ordering.
  const projectSnapshots = db.selectFrom('source_snapshots').where('project_id', '=', projectId);
  const latestTime = projectSnapshots.select('created_at').orderBy('created_at', 'desc').limit(1);
  const latestDigest = projectSnapshots.select('digest').orderBy('created_at', 'desc').limit(1);
  const result = await db.updateTable('execution_mappings')
    .set({ state: decision, confirmed_by: actor.user.id, confirmed_at: now, updated_at: now })
    .where('id', '=', mappingId).where('project_id', '=', projectId)
    .where('state', '!=', 'stale').where('revision_digest', '=', latestDigest)
    .where(eb => eb.not(eb.exists(projectSnapshots.select('id').where('created_at', '=', latestTime).where('digest', '!=', mapping.revision_digest))))
    .executeTakeFirst();
  if (Number(result.numUpdatedRows) !== 1) throw new WorkspaceError('stale-mapping', 'Mapping is not eligible for the current source. Review a new mapping against the current snapshot.', 409);
  await appendAudit(db, project.workspaceId, actor.user.id, 'mapping.' + decision, mappingId, JSON.stringify({ projectId, provenance: mapping.provenance }));
  const updated = await db.selectFrom('execution_mappings').where('id', '=', mappingId).selectAll().executeTakeFirst();
  return updated as unknown as Record<string, unknown>;
}

/** Source changes invalidate affected reviewed mappings: any confirmed or
 *  rejected mapping whose revision digest no longer matches the project's
 *  latest snapshot becomes stale until re-confirmed against the new tree. */
export async function invalidateMappingsForNewSnapshot(db: WorkspaceDb, projectId: string, newDigest: string): Promise<number> {
  const stale = await db.selectFrom('execution_mappings')
    .where('project_id', '=', projectId)
    .where('revision_digest', '!=', newDigest)
    .where(eb => eb.or([eb('state', '=', 'confirmed'), eb('state', '=', 'rejected')]))
    .select(['id', 'state'])
    .execute();
  for (const mapping of stale) {
    await db.updateTable('execution_mappings').set({ state: 'stale', updated_at: new Date().toISOString() }).where('id', '=', mapping.id).execute();
  }
  return stale.length;
}

// ---------------------------------------------------------------------------
// Phase 5 · runner control plane
// ---------------------------------------------------------------------------

const RUNNER_TTL_MS = 12 * 60 * 60 * 1000;
const LEASE_HEARTBEAT_MS = 30 * 1000;
// Failed user jobs always store null result. Only the control plane stamps
// this disposition, so runner-authored failure text cannot authorize recovery.
export const EXPIRED_LEASE_RESULT=JSON.stringify({protocol:'atc-worker-expiry-v1',disposition:'review-before-retry'});
const expiredLeaseDigest=createHash('sha256').update(EXPIRED_LEASE_RESULT).digest('hex');
const LEASE_TIMEOUT_MS = 2 * 60 * 1000;

export interface RunnerRegistration {
  runnerId: string;
  token: string;
  expiresAt: string;
}

export async function registerRunner(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, capabilities: unknown): Promise<RunnerRegistration> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (!['owner','editor'].includes(project.role)) throw new WorkspaceError('forbidden', 'Only owners and editors may register runners', 403);
  const runnerId = 'run-' + randomUUID();
  const token = 'atr_' + randomBytes(32).toString('base64url');
  const credentialHash = createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + RUNNER_TTL_MS).toISOString();
  const caps = Array.isArray(capabilities) ? capabilities.filter(item => typeof item === 'string').slice(0, 20) : [];
  await db.insertInto('runner_registrations').values({
    id: runnerId, project_id: projectId, credential_hash: credentialHash,
    capabilities: JSON.stringify(caps), status: 'active', expires_at: expiresAt,
    created_by: actor.user.id, created_at: new Date().toISOString(), last_seen_at: null
  }).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'runner.registered', runnerId, JSON.stringify({ projectId, expiresAt }));
  return { runnerId, token, expiresAt };
}

export interface RunnerIdentity {
  runnerId: string;
  projectId: string;
}

export async function authenticateRunner(db: WorkspaceDb, authorizationHeader: string | null): Promise<RunnerIdentity> {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer atr_')) throw new WorkspaceError('unauthenticated', 'Runner credential required', 401);
  const token = authorizationHeader.slice('Bearer '.length);
  const hash = createHash('sha256').update(token).digest('hex');
  const registration = await db.selectFrom('runner_registrations').where('credential_hash', '=', hash).select(['id', 'project_id', 'status', 'expires_at']).executeTakeFirst();
  if (!registration) throw new WorkspaceError('unauthenticated', 'Unknown runner credential', 401);
  if (registration.status !== 'active') throw new WorkspaceError('forbidden', 'Runner credential is ' + registration.status, 403);
  const expiresAtMs = Date.parse(registration.expires_at);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    await db.updateTable('runner_registrations').set({ status: 'expired' }).where('id', '=', registration.id).execute();
    throw new WorkspaceError('forbidden', 'Runner credential has expired', 403);
  }
  await db.updateTable('runner_registrations').set({ last_seen_at: new Date().toISOString() }).where('id', '=', registration.id).execute();
  return { runnerId: registration.id, projectId: registration.project_id };
}

export async function revokeRunner(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, runnerId: string): Promise<void> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (!['owner','editor'].includes(project.role)) throw new WorkspaceError('forbidden', 'Only owners and editors may revoke runners', 403);
  await db.updateTable('runner_registrations').set({ status: 'revoked' }).where('id', '=', runnerId).where('project_id', '=', projectId).where('status', '=', 'active').execute();
  const revoked = await db.selectFrom('runner_registrations').where('id', '=', runnerId).select(['status']).executeTakeFirst();
  if (revoked?.status === 'revoked') {
    await appendAudit(db, project.workspaceId, actor.user.id, 'runner.revoked', runnerId, JSON.stringify({ projectId }));
  }
}

export interface ManifestStep {
  argv: string[];
  timeoutMs?: number;
  maxBufferBytes?: number;
  producesEvidence?: { collector: string; scope: string; authority: string; uri: string; effectId?: string | undefined }[];
}

export interface ExecutionManifest {
  revisionDigest: string;
  repositoryRef?: string;
  scenario: string;
  isolation?: {mode:'trusted-local'}|{mode:'container-required';image:string;sourceDir:string;network:'none'};
  steps: ManifestStep[];
  budgets: { totalTimeoutMs: number; maxBufferBytes: number };
}

export function parseManifest(raw: unknown): ExecutionManifest {
  if (!raw || typeof raw !== 'object') throw new WorkspaceError('invalid-input', 'Manifest must be an object', 400);
  const manifest = raw as Record<string, unknown>;
  const revisionDigest = typeof manifest.revisionDigest === 'string' && /^[a-f0-9]{64}$/.test(manifest.revisionDigest) ? manifest.revisionDigest : null;
  if (!revisionDigest) throw new WorkspaceError('invalid-input', 'Manifest requires a valid revisionDigest (sha256 hex)', 400);
  const scenario = assertText(manifest.scenario, 'scenario');
  if (!Array.isArray(manifest.steps) || manifest.steps.length === 0 || manifest.steps.length > 20) throw new WorkspaceError('invalid-input', 'Manifest requires at least one step', 400);
  const steps: ManifestStep[] = manifest.steps.slice(0, 20).map((step: unknown) => {
    if (!step || typeof step !== 'object') throw new WorkspaceError('invalid-input', 'Each step must be an object', 400);
    const record = step as Record<string, unknown>;
    if (!Array.isArray(record.argv) || record.argv.length === 0 || record.argv.length > 64 || record.argv.some(part => typeof part !== 'string' || part.length > 512)) {
      throw new WorkspaceError('invalid-input', 'Step argv must be an array of 1-64 argument strings (no shell interpolation)', 400);
    }
    const executable = record.argv[0] as string;
    // The runner spawns argv directly (no shell), so argument content cannot
    // inject commands; shell interpreters themselves are refused so a
    // manifest cannot smuggle a shell through argv[0].
    if (/^(sh|bash|zsh|dash|ksh|fish|csh|tcsh|cmd|cmd\.exe|powershell|powershell\.exe|pwsh|pwsh\.exe)$/i.test(executable)) {
      throw new WorkspaceError('invalid-input', 'Shell interpreters are not permitted in manifests', 400);
    }
    return {
      argv: record.argv as string[],
      timeoutMs: typeof record.timeoutMs === 'number' && record.timeoutMs > 0 && record.timeoutMs <= 600000 ? record.timeoutMs : 120000,
      maxBufferBytes: typeof record.maxBufferBytes === 'number' && record.maxBufferBytes > 0 ? Math.min(record.maxBufferBytes, 8 * 1024 * 1024) : 1024 * 1024,
      producesEvidence: Array.isArray(record.producesEvidence)
        ? (record.producesEvidence as Record<string, unknown>[]).filter(entry => entry && typeof entry.collector === 'string' && typeof entry.scope === 'string' && typeof entry.authority === 'string').slice(0, 10).map(entry => ({
            collector: String(entry.collector), scope: String(entry.scope), authority: String(entry.authority), uri: String(entry.uri ?? ''),
            effectId: typeof entry.effectId === 'string' && entry.effectId.trim() !== '' ? entry.effectId.slice(0, 256) : undefined
          }))
        : undefined
    };
  });
  const budgets = {
    totalTimeoutMs: typeof manifest.budgets === 'object' && manifest.budgets !== null && typeof (manifest.budgets as Record<string, unknown>).totalTimeoutMs === 'number' && Number.isFinite((manifest.budgets as Record<string, unknown>).totalTimeoutMs) && Number((manifest.budgets as Record<string, unknown>).totalTimeoutMs) > 0 ? Math.min((manifest.budgets as Record<string, unknown>).totalTimeoutMs as number, 900000) : 300000,
    maxBufferBytes: 8 * 1024 * 1024
  };
  let isolation:ExecutionManifest['isolation'];
  if(manifest.isolation!==undefined){
    const iso=manifest.isolation as Record<string,unknown>;
    if(!iso||typeof iso!=='object')throw new WorkspaceError('invalid-input','Invalid isolation policy',400);
    if(iso.mode==='trusted-local'&&Object.keys(iso).length===1)isolation={mode:'trusted-local'};
    else if(iso.mode==='container-required'&&iso.network==='none'&&typeof iso.image==='string'&&/^sha256:[a-f0-9]{64}$/.test(iso.image)&&typeof iso.sourceDir==='string'&&/^(?:[A-Za-z]:[\\/]|\/)/.test(iso.sourceDir))isolation={mode:'container-required',image:iso.image,sourceDir:iso.sourceDir,network:'none'};
    else throw new WorkspaceError('invalid-input','Invalid or unsupported isolation policy',400);
  }
  const serialized = JSON.stringify({ revisionDigest, scenario, steps, budgets,...(isolation?{isolation}:{}) });
  if (serialized.length > MAX_MANIFEST_BYTES) throw new WorkspaceError('invalid-input', 'Manifest too large', 413);
  return { revisionDigest, scenario, steps, budgets,...(isolation?{isolation}:{}) };
}

export async function createJob(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, manifest: unknown, kind: 'comparison' | 'scenario' | 'collect_only', bindingId?: string): Promise<{ id: string; manifestDigest: string }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (!['owner','editor'].includes(project.role)) throw new WorkspaceError('forbidden', 'Only owners and editors may start executions', 403);
  const parsed = parseManifest(manifest);
  if(parsed.steps.some(step => step.producesEvidence?.some(e => ['sqlite','postgres','http'].includes(e.collector)))) {
    throw new WorkspaceError('forbidden','Primary and response collector evidence requires the reviewed investigation planner',403);
  }
  const snapshot = await db.selectFrom('source_snapshots').select('id').where('project_id','=',projectId).where('digest','=',parsed.revisionDigest).executeTakeFirst();
  if (!snapshot) throw new WorkspaceError('forbidden','Manifest revision has no source snapshot in this project',403);
  const manifestDigest = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
  const binding = bindingId ? await db.selectFrom('execution_bindings').selectAll()
    .where('id', '=', bindingId).where('project_id', '=', projectId)
    .where('revision_digest', '=', parsed.revisionDigest).where('status', '=', 'approved')
    .where('consent', '=', 1).executeTakeFirst() : undefined;
  if (!binding || !binding.approved_by || !binding.approved_at ||
      binding.approved_manifest_digest !== manifestDigest ||
      parsed.budgets.totalTimeoutMs > binding.runtime_budget_ms) {
    throw new WorkspaceError('forbidden', 'Exact manifest requires an approved execution binding', 403);
  }
  const id = 'job-' + randomUUID();
  await db.insertInto('execution_jobs').values({
    id, project_id: projectId, runner_id: null, kind,
    manifest: JSON.stringify(parsed), manifest_digest: manifestDigest,
    status: 'queued', requested_by: actor.user.id, requested_at: new Date().toISOString()
  }).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'job.created', id, JSON.stringify({ projectId, kind, manifestDigest }));
  return { id, manifestDigest };
}

export async function leaseNextJob(db: WorkspaceDb, identity: RunnerIdentity): Promise<{ id: string; leaseId: string; manifest: ExecutionManifest; kind: string } | null> {
  return db.transaction().execute(async trx=>{
    // Serialize polls for the same worker, even with separate PG pools. The
    // registration row is also the revocation/expiration authorization fence.
    const now=new Date().toISOString();
    const locked=await trx.updateTable('runner_registrations').set({last_seen_at:now})
      .where('id','=',identity.runnerId).where('project_id','=',identity.projectId).where('status','=','active')
      .where('expires_at','>',now).executeTakeFirst();
    return locked.numUpdatedRows===1n?leaseInTransaction(trx,identity):null;
  });
}
async function leaseInTransaction(db:WorkspaceDb,identity:RunnerIdentity){
  // An expired attempt may have committed external effects. Fail closed rather
  // than re-executing an ambiguous job automatically.
  const staleCutoff = new Date(Date.now() - LEASE_TIMEOUT_MS).toISOString();
  await db.updateTable('execution_jobs')
    .set({ status: 'failed', result:EXPIRED_LEASE_RESULT,result_digest:expiredLeaseDigest,completed_at: new Date().toISOString(), failure: 'Runner lease expired; external outcome may be ambiguous. Explicit review required.' })
    .where('project_id', '=', identity.projectId)
    .where('status', 'in', ['leased', 'running'])
    .where(eb => eb.or([
      eb('heartbeat_at', '<', staleCutoff),
      eb.and([eb('heartbeat_at', 'is', null), eb('leased_at', '<', staleCutoff)])
    ])).execute();
  const active = await db.selectFrom('execution_jobs').select('id')
    .where('runner_id', '=', identity.runnerId).where('status', 'in', ['leased','running']).executeTakeFirst();
  if (active) return null;
  const job = await db.selectFrom('execution_jobs')
    .where('project_id', '=', identity.projectId).where('status', '=', 'queued')
    .orderBy('requested_at', 'asc').select(['id','manifest','kind']).executeTakeFirst();
  if (!job) return null;
  const now = new Date().toISOString();
  const claim = await db.updateTable('execution_jobs')
    .set({ status: 'leased', runner_id: identity.runnerId, leased_at: now, heartbeat_at: now })
    .where('id', '=', job.id).where('status', '=', 'queued').executeTakeFirst();
  if (claim.numUpdatedRows !== 1n) return null;
  return { id: job.id, leaseId: now, manifest: JSON.parse(job.manifest) as ExecutionManifest, kind: job.kind };
}

// A late packet may arrive before the next lease poll. Fence on the worker's
// own request as well as the queue sweeper; never revive an expired attempt.
async function expireAttempt(db:WorkspaceDb, identity:RunnerIdentity, jobId:string, leaseId:string) {
  const cutoff=new Date(Date.now()-LEASE_TIMEOUT_MS).toISOString();
  await db.updateTable('execution_jobs').set({status:'failed',result:EXPIRED_LEASE_RESULT,result_digest:expiredLeaseDigest,completed_at:new Date().toISOString(),
    failure:'Runner lease expired; external outcome may be ambiguous. Explicit review required.'})
    .where('id','=',jobId).where('project_id','=',identity.projectId).where('runner_id','=',identity.runnerId)
    .where('leased_at','=',leaseId).where('status','in',['leased','running'])
    .where(eb=>eb.or([eb('heartbeat_at','<',cutoff),eb.and([eb('heartbeat_at','is',null),eb('leased_at','<',cutoff)])])).execute();
}
export async function heartbeatJob(db: WorkspaceDb, identity: RunnerIdentity, jobId: string, leaseId: string): Promise<{ status: string }> {
  await expireAttempt(db,identity,jobId,leaseId);
  const job = await db.selectFrom('execution_jobs').where('id', '=', jobId).where('project_id', '=', identity.projectId).select(['id','status','runner_id','leased_at']).executeTakeFirst();
  if (!job || job.runner_id !== identity.runnerId || job.leased_at !== leaseId) throw new WorkspaceError('not-found','Job not leased by this runner attempt',404);
  if (!['leased','running'].includes(job.status)) return { status: job.status };
  const cutoff=new Date(Date.now()-LEASE_TIMEOUT_MS).toISOString();
  const result = await db.updateTable('execution_jobs').set({ heartbeat_at: new Date().toISOString(), status: 'running' })
    .where(eb=>eb.or([eb('heartbeat_at','>=',cutoff),eb.and([eb('heartbeat_at','is',null),eb('leased_at','>=',cutoff)])]))
    .where('id', '=', jobId).where('runner_id','=',identity.runnerId).where('leased_at','=',leaseId).where('status','in',['leased','running']).executeTakeFirst();
  if (result.numUpdatedRows !== 1n) {
    const current = await db.selectFrom('execution_jobs').select('status').where('id','=',jobId).executeTakeFirst();
    return { status: current?.status ?? 'failed' };
  }
  return { status: 'running' };
}

export async function cancelJob(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, jobId: string): Promise<{ status: string }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (!['owner','editor'].includes(project.role)) throw new WorkspaceError('forbidden','Only owners and editors may cancel jobs',403);
  const job = await db.selectFrom('execution_jobs').where('id', '=', jobId).where('project_id', '=', projectId).select(['id','status']).executeTakeFirst();
  if (!job) throw new WorkspaceError('not-found','Job not found',404);
  if (job.status === 'cancelled') return { status: 'cancelled' };
  const result = await db.updateTable('execution_jobs').set({ status:'cancelled',completed_at:new Date().toISOString() })
    .where('id','=',jobId).where('status','in',['queued','leased','running']).executeTakeFirst();
  if(result.numUpdatedRows!==1n) throw new WorkspaceError('invalid-input','Job already finished',400);
  await appendAudit(db, project.workspaceId, actor.user.id, 'job.cancelled', jobId, JSON.stringify({ projectId }));
  return { status:'cancelled' };
}

function sanitizeFailureText(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[database URL redacted]')
    .replace(/\batr_[A-Za-z0-9_-]{8,}/g, '[runner token redacted]')
    .slice(0, 2000);
}

export async function completeJob(db: WorkspaceDb, identity: RunnerIdentity, jobId: string, leaseId: string, outcome: { ok:boolean; result?:unknown; failure?:string; evidence?:unknown[] }): Promise<{ accepted:boolean; evidenceStored:number }> {
  return db.transaction().execute(async trx => {
    await expireAttempt(trx,identity,jobId,leaseId);
    const job = await trx.selectFrom('execution_jobs').where('id','=',jobId).where('project_id','=',identity.projectId).select(['status','runner_id','leased_at','manifest']).executeTakeFirst();
    if (!job || job.runner_id !== identity.runnerId || job.leased_at !== leaseId) throw new WorkspaceError('not-found','Job not leased by this runner attempt',404);
    if (!['leased','running'].includes(job.status)) return { accepted:false,evidenceStored:0 };
    const now = new Date().toISOString();
    const result = outcome.ok && outcome.result !== undefined ? JSON.stringify(outcome.result) : null;
    const cutoff=new Date(Date.now()-LEASE_TIMEOUT_MS).toISOString();
    const changed = await trx.updateTable('execution_jobs').set({
      status:outcome.ok?'complete':'failed',completed_at:now,heartbeat_at:now,result,
      result_digest:result?createHash('sha256').update(result).digest('hex'):null,
      failure:outcome.ok?null:(typeof outcome.failure==='string'?sanitizeFailureText(outcome.failure):'unspecified failure')
    }).where('id','=',jobId).where('runner_id','=',identity.runnerId).where('leased_at','=',leaseId).where('status','in',['leased','running'])
      .where(eb=>eb.or([eb('heartbeat_at','>=',cutoff),eb.and([eb('heartbeat_at','is',null),eb('leased_at','>=',cutoff)])])).executeTakeFirst();
    if(changed.numUpdatedRows!==1n) return {accepted:false,evidenceStored:0};
    let evidenceStored=0;
    const manifest = JSON.parse(job.manifest) as ExecutionManifest;
    for(const record of Array.isArray(outcome.evidence)?outcome.evidence.slice(0,100):[]) {
      const validated = validateCompletionEvidence(manifest,jobId,record);
      if(validated) evidenceStored += await storeEvidence(trx,jobId,validated);
    }
    return {accepted:true,evidenceStored};
  });
}

// Runner credentials are an explicit trust boundary, not an attestation of
// arbitrary application stdout. Primary records require a manifest-declared
// independent collector and exact run/effect/revision/operation scope.
function validateCompletionEvidence(manifest: ExecutionManifest, jobId: string, record: unknown): unknown | null {
  if(!record || typeof record !== 'object') return null;
  const item = record as Record<string,unknown>;
  if(item.collector !== 'sqlite' && item.collector !== 'postgres' && item.collector !== 'http') return item;
  if(item.sourceIdentity !== manifest.revisionDigest || item.runId !== jobId ||
     typeof item.effectId !== 'string' || !item.payload || typeof item.payload !== 'object') return null;
  const payload = item.payload as Record<string,unknown>;
  for(const step of manifest.steps) for(const declaration of step.producesEvidence ?? []) {
    if(declaration.collector !== item.collector || declaration.effectId !== item.effectId || declaration.scope !== item.scope) continue;
    try {
      const config=JSON.parse(declaration.uri);
      if(item.collector === 'http') {
        const scenario=config.scenario??'sequential-retry';
        const count=scenario==='normal-success'?1:scenario==='concurrent-retries'?3:2;
        if(!['normal-success','sequential-retry','double-click','concurrent-retries','response-loss','precommit-failure'].includes(scenario))continue;
        if(config.kind !== 'http-readback-v1' || payload.collectorProtocol !== config.kind ||
           payload.operation !== config.operation || payload.correlationKey !== config.correlationKey ||
           item.completeness !== 'partial' || !Array.isArray(payload.attempts) || payload.attempts.length !== count ||
           !Array.isArray(payload.attemptsMeta) || payload.attemptsMeta.length !== count) continue;
        const digestValid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
        const valid = payload.attempts.every((attempt,index) => {
          const meta = (payload.attemptsMeta as Record<string,unknown>[])[index];
          const specialFirst=index===0&&(scenario==='response-loss'||scenario==='precommit-failure');
          const statusValid=specialFirst?(scenario==='response-loss'?attempt?.status>=200&&attempt?.status<300:attempt?.status===503):attempt?.status>=200&&attempt?.status<300;
          const outcomeValid=specialFirst?attempt?.outcomeId===null:typeof attempt?.outcomeId==='string'&&attempt.outcomeId.trim().length>0&&attempt.outcomeId.length<=256;
          return attempt && typeof attempt === 'object' && meta && attempt.attempt === index+1 &&
            meta.attempt === index+1 && attempt.status === meta.status && Number.isInteger(attempt.status) &&
            statusValid && outcomeValid &&
            attempt.operation === config.operation && attempt.correlationKey === config.correlationKey &&
            digestValid(meta.requestDigest) && digestValid(meta.responseDigest);
        });
        const metaList=payload.attemptsMeta;
        if(!valid||!metaList.every(meta=>meta.requestDigest===metaList[0].requestDigest))continue;
        if(config.scenario!==undefined){
          if(payload.scenario!==scenario||!payload.attemptsMeta.every(meta=>typeof meta.dispatchedNs==='string'&&/^\d{1,30}$/.test(meta.dispatchedNs)&&typeof meta.observedNs==='string'&&/^\d{1,30}$/.test(meta.observedNs)&&BigInt(meta.observedNs)>BigInt(meta.dispatchedNs)))continue;
          const meta=payload.attemptsMeta;
          if(['double-click','concurrent-retries'].includes(scenario)&&(!payload.dispatchOverlap||BigInt(meta[1].dispatchedNs)>=BigInt(meta[0].observedNs)))continue;
        }
        if(scenario==='response-loss'||scenario==='precommit-failure'){
          const boundary=payload.boundary as {observedAt?:unknown;collectors?:unknown[]}|undefined;
          const expected=scenario==='response-loss'?1:0;
          if(!boundary||typeof boundary.observedAt!=='string'||!Number.isFinite(Date.parse(boundary.observedAt))||!Array.isArray(boundary.collectors)||!boundary.collectors.length||!boundary.collectors.every(c=>c&&typeof c==='object'&&typeof (c as any).id==='string'&&(c as any).rows===expected&&digestValid((c as any).identityDigest)))continue;
          if(payload.failureMechanism!=='injected '+config.faultAdapter)continue;
        }
        return item;
      }
      if(config.kind !== (item.collector==='postgres'?'postgres-readback-v1':'sqlite-readback-v1') || payload.collectorProtocol !== config.kind ||
        payload.table !== config.table || payload.operation !== config.operation ||
        payload.correlationKey !== config.correlationKey || payload.scriptSha256 !== config.scriptSha256 ||
        !Array.isArray(payload.rows) || payload.beforeCount !== 0 || payload.afterCount !== payload.rows.length ||
        (config.collectorId!==undefined&&(payload.collectorId!==config.collectorId||typeof payload.observedAtBefore!=='string'||typeof payload.observedAtAfter!=='string'||!Number.isFinite(Date.parse(payload.observedAtBefore))||!Number.isFinite(Date.parse(payload.observedAtAfter))||Date.parse(payload.observedAtAfter)<Date.parse(payload.observedAtBefore)))) continue;
      return item;
    } catch { /* malformed or old collector declaration is not trusted */ }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Phase 6 · collector SDK + evidence records
// ---------------------------------------------------------------------------

export interface CollectorDescriptor {
  name: string;
  version: string;
  observationScope: string;
  authority: 'primary-record' | 'telemetry' | 'response' | 'derived';
  completeness: 'full' | 'partial' | 'unknown';
  limitations: string[];
}

export const COLLECTOR_REGISTRY: CollectorDescriptor[] = [
  { name: 'sqlite', version: '1', observationScope: 'rows read from the declared database file after the run', authority: 'primary-record', completeness: 'full', limitations: ['read-only connection', 'evidence covers only the declared tables and run window'] },
  { name: 'postgres', version: '1', observationScope: 'rows read from the declared schema after the run', authority: 'primary-record', completeness: 'full', limitations: ['requires read-only credentials', 'telemetry is never treated as durable proof'] },
  { name: 'http', version: '1', observationScope: 'request/response pairs recorded during the run', authority: 'response', completeness: 'partial', limitations: ['an HTTP response alone never proves durable persistence'] },
  { name: 'otel', version: '1', observationScope: 'spans imported from an OTLP/JSON export for the run', authority: 'telemetry', completeness: 'partial', limitations: ['spans describe observed attempts, not committed effects'] },
  { name: 'events', version: '1', observationScope: 'structured application events emitted during the run', authority: 'telemetry', completeness: 'partial', limitations: ['application-declared events are claims until cross-checked'] }
];

export function describeCollector(name: string): CollectorDescriptor {
  const found = COLLECTOR_REGISTRY.find(collector => collector.name === name);
  if (!found) throw new WorkspaceError('invalid-input', 'Unknown collector: ' + name, 400);
  return found;
}

export async function storeEvidence(db: WorkspaceDb, jobId: string, record: unknown): Promise<number> {
  if (!record || typeof record !== 'object') return 0;
  const entry = record as Record<string, unknown>;
  const collector = typeof entry.collector === 'string' ? entry.collector : null;
  if (!collector) return 0;
  const descriptor = COLLECTOR_REGISTRY.find(item => item.name === collector);
  if (!descriptor) return 0;
  const payload = typeof entry.payload === 'object' && entry.payload !== null ? JSON.stringify(entry.payload) : null;
  const effectId = typeof entry.effectId === 'string' && entry.effectId.trim() !== '' ? entry.effectId.slice(0, 256) : null;
  if (!payload || payload.length > 1024 * 1024) return 0;
  const id = 'evd-' + randomUUID();
  await db.insertInto('evidence_records').values({
    id, job_id: jobId, effect_id: effectId, collector: descriptor.name, collector_version: descriptor.version,
    scope: typeof entry.scope === 'string' ? entry.scope.slice(0, 256) : 'run',
    authority: descriptor.authority,
    completeness: entry.completeness === 'full' || entry.completeness === 'partial' || entry.completeness === 'unknown' ? entry.completeness : descriptor.completeness,
    source_identity: typeof entry.sourceIdentity === 'string' ? entry.sourceIdentity.slice(0, 256) : null,
    run_id: typeof entry.runId === 'string' ? entry.runId.slice(0, 128) : null,
    recorded_at: typeof entry.recordedAt === 'string' ? entry.recordedAt : new Date().toISOString(),
    payload_digest: createHash('sha256').update(payload).digest('hex'),
    payload
  }).execute();
  return 1;
}

export async function listEvidence(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, jobId: string): Promise<Record<string, unknown>[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const job = await db.selectFrom('execution_jobs').where('id', '=', jobId).where('project_id', '=', projectId).select(['id']).executeTakeFirst();
  if (!job) throw new WorkspaceError('not-found', 'Job not found', 404);
  return (await db.selectFrom('evidence_records')
    .where('job_id', '=', jobId)
    .orderBy('recorded_at', 'asc')
    .select(['id', 'collector', 'collector_version', 'scope', 'authority', 'completeness', 'source_identity', 'run_id', 'recorded_at', 'payload_digest', 'payload', 'withdrawn_at', 'withdrawn_by', 'withdrawal_reason', 'effect_id'])
    .limit(500)
    .execute()) as unknown as Record<string, unknown>[];}

export async function withdrawEvidence(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, jobId: string, evidenceId: string, reason: string): Promise<Record<string, unknown>> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not withdraw evidence', 403);
  const record = await db.selectFrom('evidence_records')
    .innerJoin('execution_jobs', 'execution_jobs.id', 'evidence_records.job_id')
    .where('evidence_records.id', '=', evidenceId)
    .where('evidence_records.job_id', '=', jobId)
    .where('execution_jobs.project_id', '=', projectId)
    .select(['evidence_records.id'])
    .executeTakeFirst();
  if (!record) throw new WorkspaceError('not-found', 'Evidence record not found for this job', 404);
  await db.updateTable('evidence_records').set({
    withdrawn_at: new Date().toISOString(),
    withdrawn_by: actor.user.id,
    withdrawal_reason: assertText(reason, 'withdrawal reason')
  }).where('id', '=', evidenceId).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'evidence.withdrawn', evidenceId, JSON.stringify({ projectId, jobId, reason: assertText(reason, 'withdrawal reason') }));
  await supersedeFindingsForEvidence(db, jobId, evidenceId, assertText(reason, 'withdrawal reason'));
  const updated = await db.selectFrom('evidence_records').where('id', '=', evidenceId).selectAll().executeTakeFirst();
  return updated as unknown as Record<string, unknown>;
}

/** Material modification of evidence invalidates dependent current
 *  findings: their conclusions were derived from evidence that no longer
 *  stands. Historical reports keep the superseded finding visible and
 *  clearly marked. */
export async function supersedeFindingsForEvidence(db: WorkspaceDb, jobId: string, evidenceId: string, reason: string): Promise<number> {
  const dependent = await db.selectFrom('investigation_steps')
    .where('job_id', '=', jobId)
    .select(['investigation_id'])
    .execute();
  const investigationIds = [...new Set(dependent.map(row => row.investigation_id))];
  let count = 0;
  for (const investigationId of investigationIds) {
    const findings = await db.selectFrom('findings')
      .where('investigation_id', '=', investigationId)
      .where('superseded_at', 'is', null)
      .select(['id','evidence_refs'])
      .execute();
    for (const finding of findings) {
      try {const used=JSON.parse(finding.evidence_refs??'{}')?.evaluation?.usedEvidence;if(Array.isArray(used)&&!used.includes(evidenceId))continue;}catch {/* conservative legacy fallback */}
      await db.updateTable('findings').set({
        superseded_at: new Date().toISOString(),
        superseded_reason: 'Superseded: supporting evidence ' + evidenceId.slice(0, 12) + '… was withdrawn (' + reason.slice(0, 120) + ').'
      }).where('id', '=', finding.id).execute();
      count += 1;
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// Build 19 · application-bound execution
// ---------------------------------------------------------------------------

export interface BindingInput {
  revisionDigest: unknown;
  repositoryRef?: unknown;
  runnerSelection?: unknown;
  startupManifest: unknown;      // argv array of the application's own start command
  readinessCheck: unknown;       // URL or command the runner polls before experiments
  authorizedEndpoints: unknown;  // explicit list of endpoints experiments may touch
  collectorConfig: unknown;      // collectors to attach
  cleanupProcedure?: unknown;
  runtimeBudgetMs?: unknown;
  approvedManifest?: unknown; // Optional exact raw manifest for explicit advanced execution.
  consent: unknown;              // explicit human consent for executing THIS app
}

function assertBindingText(value: unknown, field: string, max = 4096): string {
  if (typeof value !== 'string' || value.trim() === '') throw new WorkspaceError('invalid-input', field + ' is required', 400);
  if (value.length > max) throw new WorkspaceError('invalid-input', field + ' too large', 413);
  return value.trim();
}

export async function createExecutionBinding(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, input: BindingInput): Promise<{ id: string }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (!['owner', 'editor'].includes(project.role)) throw new WorkspaceError('forbidden', 'Only owners and editors may create execution bindings', 403);
  const revisionDigest = assertBindingText(input.revisionDigest, 'revisionDigest', 64);
  if (!/^[a-f0-9]{64}$/.test(revisionDigest)) throw new WorkspaceError('invalid-input', 'revisionDigest must be a sha256 hex digest', 400);
  const startupManifest = assertBindingText(input.startupManifest, 'startupManifest');
  // Startup manifests are argv arrays; shell interpreters are refused here
  // exactly as they are in experiment manifests.
  let argv: string[] = [];
  try {
    const parsed = JSON.parse(startupManifest) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 64 || parsed.some(part => typeof part !== 'string' || part.length > 512)) {
      throw new Error('shape');
    }
    argv = parsed as string[];
  } catch {
    throw new WorkspaceError('invalid-input', 'startupManifest must be a JSON array of 1-64 argv strings', 400);
  }
  if (/^(sh|bash|zsh|dash|ksh|fish|csh|tcsh|cmd|cmd\.exe|powershell|powershell\.exe|pwsh|pwsh\.exe)$/i.test(argv[0])) {
    throw new WorkspaceError('invalid-input', 'Shell interpreters are not permitted in startup manifests', 400);
  }
  const consent = input.consent === true;
  let approvedManifestDigest: string | null = null;
  if(input.approvedManifest !== undefined) {
    const manifest = parseManifest(input.approvedManifest);
    if(manifest.revisionDigest !== revisionDigest) throw new WorkspaceError('invalid-input','Manifest revision must match binding',400);
    approvedManifestDigest = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  }
  const id = 'bnd-' + randomUUID();
  const now = new Date().toISOString();
  await db.insertInto('execution_bindings').values({
    id, project_id: projectId, revision_digest: revisionDigest,
    repository_ref: typeof input.repositoryRef === 'string' ? input.repositoryRef.slice(0, 256) : null,
    runner_selection: assertBindingText(input.runnerSelection ?? 'local', 'runnerSelection', 128),
    startup_manifest: JSON.stringify(argv),
    readiness_check: assertBindingText(input.readinessCheck, 'readinessCheck', 1024),
    authorized_endpoints: assertBindingText(input.authorizedEndpoints, 'authorizedEndpoints', 4096),
    collector_config: assertBindingText(input.collectorConfig, 'collectorConfig', 4096),
    cleanup_procedure: typeof input.cleanupProcedure === 'string' ? input.cleanupProcedure.slice(0, 2048) : 'remove the disposable work directory',
    runtime_budget_ms: typeof input.runtimeBudgetMs === 'number' && input.runtimeBudgetMs > 0 ? Math.min(input.runtimeBudgetMs, 900000) : 300000,
    approved_manifest_digest: approvedManifestDigest,
    consent: consent ? 1 : 0,
    approved_by: consent ? actor.user.id : null,
    approved_at: consent ? now : null,
    status: consent ? 'approved' : 'draft',
    created_at: now, updated_at: now
  }).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'binding.created', id, JSON.stringify({ projectId, revisionDigest: revisionDigest.slice(0, 12), consent }));
  return { id };
}

export async function listExecutionBindings(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown>[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  return (await db.selectFrom('execution_bindings')
    .where('project_id', '=', projectId)
    .orderBy('updated_at', 'desc')
    .select(['id', 'revision_digest', 'repository_ref', 'runner_selection', 'readiness_check', 'authorized_endpoints', 'runtime_budget_ms', 'consent', 'status', 'approved_by', 'approved_at', 'created_at', 'updated_at'])
    .limit(50)
    .execute()) as unknown as Record<string, unknown>[];
}

export async function getJob(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, jobId: string): Promise<Record<string, unknown>> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const job = await db.selectFrom('execution_jobs').where('id', '=', jobId).where('project_id', '=', projectId).select(['id', 'kind', 'status', 'manifest_digest', 'requested_by', 'requested_at', 'leased_at', 'completed_at', 'result_digest', 'failure']).executeTakeFirst();
  if (!job) throw new WorkspaceError('not-found', 'Job not found', 404);
  return job as unknown as Record<string, unknown>;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}
