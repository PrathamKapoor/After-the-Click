import { randomUUID, createHash } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { provisionPersonalWorkspace } from './provision.ts';

export class WorkspaceError extends Error {
  status: number;
  code: string;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export type MembershipRole = 'owner' | 'editor' | 'reviewer' | 'viewer';

export interface SessionUser {
  id: string;
  name?: string;
  email?: string;
  image?: string | null;
}

export interface AuthenticatedRequest {
  user: SessionUser;
  session: { id: string; expiresAt: Date | string };
}

const WRITE_ROLES: MembershipRole[] = ['owner', 'editor'];
const ADMIN_ROLES: MembershipRole[] = ['owner'];

const MAX_NAME_LENGTH = 120;
const MAX_TEXT_LENGTH = 8192;
const MAX_PAYLOAD_LENGTH = 65536;

export function assertText(value: unknown, field: string, maxLength: number = MAX_TEXT_LENGTH): string {
  if (typeof value !== 'string' || value.trim() === '') throw new WorkspaceError('invalid-input', field + ' is required', 400);
  if (value.length > maxLength) throw new WorkspaceError('invalid-input', field + ' exceeds ' + maxLength + ' characters', 413);
  return value.trim();
}

export async function requireMembership(db: WorkspaceDb, userId: string, workspaceId: string): Promise<{ workspaceId: string; role: MembershipRole; kind: string; name: string; ownerUserId: string }> {
  const row = await db.selectFrom('workspaces')
    .innerJoin('workspace_members', join => join.onRef('workspace_members.workspace_id', '=', 'workspaces.id').on('workspace_members.user_id', '=', userId))
    .where('workspaces.id', '=', workspaceId)
    .select(['workspaces.id', 'workspaces.kind', 'workspaces.name', 'workspaces.owner_user_id', 'workspace_members.role'])
    .executeTakeFirst();
  if (!row) throw new WorkspaceError('not-found', 'Workspace not found or access denied', 404);
  return { workspaceId: row.id, role: row.role as MembershipRole, kind: row.kind, name: row.name, ownerUserId: row.owner_user_id };
}

export async function requireProjectMembership(db: WorkspaceDb, userId: string, projectId: string): Promise<{ role: MembershipRole; workspaceId: string; projectName: string }> {
  const row = await db.selectFrom('projects')
    .where('projects.id', '=', projectId)
    .select(['workspace_id', 'name'])
    .executeTakeFirst();
  if (!row) throw new WorkspaceError('not-found', 'Project not found', 404);
  const membership = await requireMembership(db, userId, row.workspace_id);
  return { role: membership.role, workspaceId: row.workspace_id, projectName: row.name };
}

function assertRole(role: MembershipRole, allowed: MembershipRole[], action: string): void {
  if (!allowed.includes(role)) throw new WorkspaceError('forbidden', 'Role ' + role + ' may not ' + action, 403);
}

export async function createProject(db: WorkspaceDb, actor: AuthenticatedRequest, workspaceId: string, name: unknown): Promise<{ id: string }> {
  const membership = await requireMembership(db, actor.user.id, workspaceId);
  assertRole(membership.role, WRITE_ROLES, 'create projects');
  const trimmed = assertText(name, 'Project name', MAX_NAME_LENGTH);
  const id = 'prj-' + randomUUID();
  const now = new Date().toISOString();
  await db.insertInto('projects').values({ id, workspace_id: workspaceId, name: trimmed, created_at: now }).execute();
  await appendAudit(db, workspaceId, actor.user.id, 'project.created', id, JSON.stringify({ name: trimmed }));
  return { id };
}

export async function listProjects(db: WorkspaceDb, actor: AuthenticatedRequest, workspaceId: string): Promise<{ id: string; name: string; created_at: string; onboarding_step: string | null }[]> {
  await requireMembership(db, actor.user.id, workspaceId);
  return (await db.selectFrom('projects')
    .where('workspace_id', '=', workspaceId)
    .orderBy('created_at', 'desc')
    .select(['id', 'name', 'created_at', 'onboarding_step'])
    .limit(200)
    .execute()).map(row => ({ id: row.id, name: row.name, created_at: row.created_at, onboarding_step: row.onboarding_step ?? null }));
}

export async function createContract(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, input: Record<string, unknown>): Promise<{ id: string }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  assertRole(project.role, WRITE_ROLES, 'create contracts');
  const title = assertText(input.title, 'Contract title', MAX_NAME_LENGTH);
  const promiseText = assertText(input.promiseText, 'Promise text');
  const payload = typeof input.payload === 'object' && input.payload !== null ? JSON.stringify(input.payload) : null;
  if (payload && payload.length > MAX_PAYLOAD_LENGTH) throw new WorkspaceError('invalid-input', 'Contract payload too large', 413);
  const digest = await digestOf({ title, promiseText, payload });
  const id = 'ctr-' + randomUUID();
  const now = new Date().toISOString();
  await db.insertInto('reviewed_contracts').values({
    id, project_id: projectId, title, promise_text: promiseText,
    payload: payload ?? '{}', digest, version: 1,
    state: 'draft', reviewed_by: null, reviewed_at: null,
    created_at: now, updated_at: now
  }).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'contract.created', id, JSON.stringify({ projectId, title }));
  return { id };
}

export async function listContracts(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown>[]> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  void project;
  return (await db.selectFrom('reviewed_contracts')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'title', 'promise_text', 'digest', 'version', 'state', 'reviewed_by', 'reviewed_at', 'created_at', 'updated_at'])
    .limit(200)
    .execute()) as unknown as Record<string, unknown>[];
}

export async function createInvestigation(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, objective: unknown): Promise<{ id: string }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  assertRole(project.role, WRITE_ROLES, 'create investigations');
  const trimmed = assertText(objective, 'Investigation objective');
  const id = 'inv-' + randomUUID();
  const now = new Date().toISOString();
  await db.insertInto('investigations').values({
    id, project_id: projectId, objective: trimmed, status: 'planned',
    result: null, created_by: actor.user.id, created_at: now, updated_at: now
  }).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'investigation.created', id, JSON.stringify({ projectId }));
  return { id };
}

export async function listInvestigations(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown>[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  return (await db.selectFrom('investigations')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'objective', 'status', 'result', 'created_by', 'created_at', 'updated_at'])
    .limit(200)
    .execute()) as unknown as Record<string, unknown>[];
}

export async function getInvestigation(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, investigationId: string): Promise<Record<string, unknown>> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const row = await db.selectFrom('investigations')
    .where('id', '=', investigationId)
    .where('project_id', '=', projectId)
    .select(['id', 'objective', 'status', 'result', 'created_by', 'created_at', 'updated_at'])
    .executeTakeFirst();
  if (!row) throw new WorkspaceError('not-found', 'Investigation not found', 404);
  return row as unknown as Record<string, unknown>;
}

export async function listAuditEvents(db: WorkspaceDb, actor: AuthenticatedRequest, workspaceId: string): Promise<Record<string, unknown>[]> {
  const membership = await requireMembership(db, actor.user.id, workspaceId);
  void membership;
  return (await db.selectFrom('audit_events')
    .where('workspace_id', '=', workspaceId)
    .orderBy('created_at', 'desc')
    .select(['id', 'actor_user_id', 'action', 'target', 'detail', 'created_at'])
    .limit(200)
    .execute()) as unknown as Record<string, unknown>[];
}

export async function appendAudit(db: WorkspaceDb, workspaceId: string, actorUserId: string | null, action: string, target: string, detail: string | null): Promise<void> {
  await db.insertInto('audit_events').values({
    id: 'ae-' + randomUUID(),
    workspace_id: workspaceId,
    actor_user_id: actorUserId,
    action,
    target,
    detail,
    created_at: new Date().toISOString()
  }).execute();
}

export async function userOverview(db: WorkspaceDb, actor: AuthenticatedRequest, allowProvision = true): Promise<Record<string, unknown>> {
  const workspaces = (await db.selectFrom('workspaces')
    .innerJoin('workspace_members', join => join.onRef('workspace_members.workspace_id', '=', 'workspaces.id').on('workspace_members.user_id', '=', actor.user.id))
    .select(['workspaces.id', 'workspaces.name', 'workspaces.kind', 'workspaces.owner_user_id', 'workspace_members.role'])
    .orderBy('workspaces.created_at', 'asc')
    .limit(50)
    .execute()) as unknown as Record<string, unknown>[];
  const personal = workspaces.find(space => space.kind === 'personal');
  if (!personal && allowProvision) {
    await provisionPersonalWorkspace(db, actor.user.id, actor.user.name ?? actor.user.email ?? 'Personal workspace');
    return userOverview(db, actor, false);
  }
  void personal;
  return { user: actor.user, workspaces };
}

export async function exportUserData(db: WorkspaceDb, actor: AuthenticatedRequest): Promise<Record<string, unknown>> {
  const userId = actor.user.id;
  const memberships = (await db.selectFrom('workspace_members').where('user_id', '=', userId).selectAll().execute()) as unknown as Record<string, unknown>[];
  const workspaceIds = memberships.map(row => String(row.workspace_id));
  const spaces = workspaceIds.length
    ? (await db.selectFrom('workspaces').where('id', 'in', workspaceIds).selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const projects = workspaceIds.length
    ? (await db.selectFrom('projects').where('workspace_id', 'in', workspaceIds).selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const projectIds = projects.map(row => String(row.id));
  const contracts = projectIds.length
    ? (await db.selectFrom('reviewed_contracts').where('project_id', 'in', projectIds).selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const investigations = projectIds.length
    ? (await db.selectFrom('investigations').where('project_id', 'in', projectIds).selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const audit = workspaceIds.length
    ? (await db.selectFrom('audit_events').where('workspace_id', 'in', workspaceIds).where('actor_user_id', '=', userId).selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  // Source intelligence and review scope, project-scoped to the user's
  // accessible projects. Credentials, session secrets, forbidden source
  // material and other tenants' data are excluded (documented in scope).
  const snapshots = projectIds.length
    ? (await db.selectFrom('source_snapshots').where('project_id', 'in', projectIds).orderBy('created_at', 'asc').selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const snapshotIds = snapshots.map(row => String(row.id));
  const candidates = snapshotIds.length
    ? (await db.selectFrom('discovered_candidates').where('snapshot_id', 'in', snapshotIds).selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const obligations = projectIds.length
    ? (await db.selectFrom('obligations').where('project_id', 'in', projectIds).orderBy('created_at', 'asc').selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const guidance = projectIds.length
    ? (await db.selectFrom('guidance_entries').where('project_id', 'in', projectIds).orderBy('created_at', 'asc').selectAll().execute()) as unknown as Record<string, unknown>[]
    : [];
  const counts = {
    workspaces: spaces.length,
    projects: projects.length,
    sourceSnapshots: snapshots.length,
    discoveredCandidates: candidates.length,
    reviewedContracts: contracts.length,
    obligations: obligations.length,
    guidanceEntries: guidance.length,
    investigations: investigations.length,
    auditEvents: audit.length
  };
  const recordSet = JSON.stringify({
    memberships, workspaces: spaces, projects, reviewedContracts: contracts,
    sourceSnapshots: snapshots, discoveredCandidates: candidates, obligations,
    guidanceEntries: guidance, investigations, auditEvents: audit
  });
  const countsDigest = createHash('sha256').update(JSON.stringify(counts)).digest('hex').slice(0, 16);
  const recordSetDigest = createHash('sha256').update(recordSet).digest('hex').slice(0, 16);
  return {
    exportVersion: 1,
    exportedAt: new Date().toISOString(),
    scope: {
      tenant: userId,
      includedWorkspaces: workspaceIds,
      excluded: ['credentials', 'forbiddenSourceMaterial', 'otherTenants']
    },
    user: { id: actor.user.id, email: actor.user.email ?? null, name: actor.user.name ?? null },
    memberships,
    workspaces: spaces,
    projects,
    sourceSnapshots: snapshots,
    discoveredCandidates: candidates,
    reviewedContracts: contracts,
    obligations,
    guidanceEntries: guidance,
    investigations,
    auditEvents: audit,
    counts: { byType: counts, total: Object.values(counts).reduce((sum: number, n: number) => sum + n, 0) },
    hashes: { recordSetDigest, countsDigest }
  };
}

export async function deleteAccount(db: WorkspaceDb, actor: AuthenticatedRequest): Promise<{ deleted: true; workspacesRemoved: number }> {
  const userId = actor.user.id;
  return db.transaction().execute(async trx => {
    const ownedRows = await trx.selectFrom('workspaces')
      .innerJoin('workspace_members', join => join.onRef('workspace_members.workspace_id', '=', 'workspaces.id').on('workspace_members.user_id', '=', userId))
      .where('workspaces.owner_user_id', '=', userId)
      .where('workspace_members.role', '=', 'owner')
      .select('workspaces.id')
      .execute();
    for (const row of ownedRows) {
      await trx.deleteFrom('workspaces').where('id', '=', row.id).execute();
    }
    await trx.deleteFrom('workspace_members').where('user_id', '=', userId).execute();
    await trx.deleteFrom('session').where('userId', '=', userId).execute();
    await trx.deleteFrom('account').where('userId', '=', userId).execute();
    await trx.deleteFrom('user').where('id', '=', userId).execute();
    return { deleted: true, workspacesRemoved: ownedRows.length };
  });
}

async function digestOf(value: unknown): Promise<string> {
  const { digest } = await import('../contracts.ts');
  return digest(value);
}
