// Build 14 · source snapshot import + discovery persistence.
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, assertText, appendAudit, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';
import { discoverFromSource, snapshotIdentity, type Candidate, type SourceFile } from './source-discovery.ts';
import { proposeOnboarding, type OnboardingProposal } from './onboarding-proposal.ts';

export const IMPORT_LIMITS = {
  maxFiles: 400,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 4 * 1024 * 1024
};

export interface SourceImport {
  origin: 'upload' | 'repository';
  repositoryRef?: string | undefined;
  files: { path: string; content: string }[];
}

export interface ImportedSnapshot {
  snapshotId: string;
  digest: string;
  fileCount: number;
  byteCount: number;
  candidates: Candidate[];
  onboardingStep: string;
  proposal: OnboardingProposal | null;
}

function normalizePath(raw: string): string {
  const cleaned = raw.replaceAll('\\', '/').replace(/^\.?\//, '');
  if (cleaned.includes('..') || cleaned.startsWith('/') || cleaned.length > 256 || cleaned.trim() === '') {
    throw new WorkspaceError('invalid-input', 'Invalid source path: ' + JSON.stringify(cleaned.slice(0, 40)), 400);
  }
  return cleaned;
}

/** Import changes the current source and invalidates mappings, so read/review
 * membership alone cannot authorize it. Check before remote fetch or writes. */
async function requireSourceWriter(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string) {
  const member = await requireProjectMembership(db, actor.user.id, projectId);
  if (member.role !== 'owner' && member.role !== 'editor') {
    throw new WorkspaceError('forbidden', 'Only owners and editors may import source', 403);
  }
  return member;
}

export interface SnapshotMeta {
  origin: 'upload' | 'repository';
  repositoryRef?: string | undefined;
}

export async function persistSourceSnapshot(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, files: SourceFile[], meta: SnapshotMeta): Promise<ImportedSnapshot> {
  const membership = await requireSourceWriter(db, actor, projectId);
  let discovery;
  try {
    discovery = discoverFromSource(files);
  } catch (error) {
    throw new WorkspaceError('invalid-input', error instanceof Error ? error.message : 'Source could not be analysed', 400);
  }
  const identity = snapshotIdentity(files);
  // A failed static suggestion must not prevent ordinary source import.
  // Persist only the bounded draft, never the imported source or permissions.
  let proposal: OnboardingProposal | null = null;
  let proposalJson: string | null = null;
  try {
    const candidate = proposeOnboarding(files);
    const serialized = JSON.stringify(candidate);
    if (candidate.revisionDigest === identity.digest && candidate.reviewState === 'draft' &&
        candidate.bindingDraft.consent === false && Buffer.byteLength(serialized,'utf8') <= 256*1024) {
      proposal = candidate; proposalJson = serialized;
    }
  } catch { /* unsupported, ambiguous or oversized source: keep manual onboarding */ }
  const now = new Date().toISOString();
  const snapshotId = 'snap-' + randomUUID();
  await db.insertInto('source_snapshots').values({
    id: snapshotId, project_id: projectId, digest: identity.digest, proposal_json: proposalJson,
    file_count: identity.fileCount, byte_count: identity.byteCount,
    origin: meta.origin, repository_ref: meta.repositoryRef ?? null,
    created_by: actor.user.id, created_at: now
  }).execute();
  for (const candidate of discovery.candidates) {
    await db.insertInto('discovered_candidates').values({
      id: 'cnd-' + randomUUID(), snapshot_id: snapshotId,
      kind: candidate.kind, method: candidate.method ?? null, path: candidate.path ?? null,
      file: candidate.file, line: candidate.line, classification: candidate.classification,
      engine: candidate.engine ?? null, detail: candidate.detail, created_at: now
    }).execute();
  }
  await db.updateTable('projects').set({ onboarding_step: 'review_candidates' }).where('id', '=', projectId).execute();
  // Build 30: persist the actual user-facing wording discovered in source so
  // the guidance registry shows real strings with exact locations, not route
  // labels. Unreviewed classification is explicit. The discovery input is
  // adapted from the imported files (path → file, content → text).
  const { discoverGuidance } = await import('../guidance-discovery.ts');
  const guidanceInputs = files.map(file => ({
    file: file.path,
    absolute: file.path,
    digest: file.path,
    text: file.content
  }));
  const guidance = discoverGuidance(guidanceInputs as never, identity.digest).slice(0, 200);
  for (const entry of guidance) {
    await db.insertInto('guidance_entries').values({
      id: 'gui-' + randomUUID(), project_id: projectId, snapshot_id: snapshotId,
      wording: entry.text.slice(0, 2048), source_file: entry.source.file,
      source_line: entry.source.startLine, interaction: entry.interaction ?? '',
      trigger_phrase: String((entry as { trigger?: string }).trigger ?? ''), classification: entry.classification ?? 'unreviewed',
      revision_digest: identity.digest, created_at: now
    }).execute();
  }
  // Source changes invalidate reviewed mappings against the previous tree.
  const { invalidateMappingsForNewSnapshot } = await import('./execution.ts');
  const invalidated = await invalidateMappingsForNewSnapshot(db, projectId, identity.digest);
  await appendAudit(db, membership.workspaceId, actor.user.id, 'source.imported', snapshotId, JSON.stringify({ projectId, digest: identity.digest, fileCount: identity.fileCount, origin: meta.origin, repositoryRef: meta.repositoryRef ?? null, invalidatedMappings: invalidated }));
  return { snapshotId, digest: identity.digest, fileCount: identity.fileCount, byteCount: identity.byteCount, candidates: discovery.candidates, onboardingStep: 'review_candidates', proposal };
}

export async function importSourceSnapshot(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, input: unknown): Promise<ImportedSnapshot> {
  await requireSourceWriter(db, actor, projectId);
  const body = input as Record<string, unknown>;
  if (!body || typeof body !== 'object') throw new WorkspaceError('invalid-input', 'Expected a JSON import body', 400);
  if (!Array.isArray(body.files)) throw new WorkspaceError('invalid-input', 'files must be an array', 400);
  if (body.files.length > IMPORT_LIMITS.maxFiles) throw new WorkspaceError('invalid-input', 'Too many files (limit ' + IMPORT_LIMITS.maxFiles + ')', 413);
  const files: SourceFile[] = body.files.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new WorkspaceError('invalid-input', 'Each file needs path and content', 400);
    const record = entry as Record<string, unknown>;
    if (typeof record.content !== 'string') throw new WorkspaceError('invalid-input', 'File content must be a string', 400);
    const content = record.content;
    if (Buffer.byteLength(content, 'utf8') > IMPORT_LIMITS.maxFileBytes) {
      throw new WorkspaceError('invalid-input', 'File ' + String(record.path ?? '').slice(0, 60) + ' exceeds the per-file import limit', 413);
    }
    return { path: normalizePath(String(record.path ?? '')), content };
  });
  const totalBytes = files.reduce((total, file) => total + Buffer.byteLength(file.content, 'utf8'), 0);
  if (totalBytes > IMPORT_LIMITS.maxTotalBytes) throw new WorkspaceError('invalid-input', 'Import exceeds ' + IMPORT_LIMITS.maxTotalBytes + ' bytes', 413);
  return persistSourceSnapshot(db, actor, projectId, files, { origin: 'upload' });
}

// Phase 3 · repository-backed snapshot import through the connector.
export async function importRepositorySnapshot(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, input: unknown, tokenProvider?: () => string | undefined): Promise<ImportedSnapshot> {
  await requireSourceWriter(db, actor, projectId);
  const body = input as Record<string, unknown>;
  if (!body || typeof body !== 'object') throw new WorkspaceError('invalid-input', 'Expected a repository import body', 400);
  const owner = assertText(body.owner, 'owner', 100);
  const repository = assertText(body.repository, 'repository', 100);
  const ref = typeof body.ref === 'string' && body.ref.trim() !== '' ? assertText(body.ref, 'ref', 200) : undefined;
  const { RepositoryConnector, DEFAULT_CONNECTOR_LIMITS } = await import('./repository-connector.ts');
  const connector = new RepositoryConnector(fetch, DEFAULT_CONNECTOR_LIMITS, tokenProvider);
  const snapshotResult = await (async (): Promise<import('./repository-connector.ts').RepositorySnapshot> => {
    try {
      return await connector.snapshot({ owner, repository, ref });
    } catch (error) {
      throw new WorkspaceError('repository-unavailable', error instanceof Error ? error.message : 'Repository snapshot failed', 502);
    }
  })();
  if (snapshotResult.sourceFiles.length === 0) throw new WorkspaceError('invalid-input', 'The repository snapshot contains no analysable source files', 400);
  const imported = await persistSourceSnapshot(db, actor, projectId, snapshotResult.sourceFiles, {
    origin: 'repository',
    repositoryRef: snapshotResult.repository + '@' + (snapshotResult.commitSha ?? snapshotResult.resolvedRef ?? 'unknown')
  });
  await appendAudit(db, (await requireProjectMembership(db, actor.user.id, projectId)).workspaceId, actor.user.id, 'repository.connected', imported.snapshotId, JSON.stringify({ repository: snapshotResult.repository, commitSha: snapshotResult.commitSha ?? null, dependencyDigest: snapshotResult.dependencyIdentity?.digest ?? null, skipped: snapshotResult.skipped }));
  return imported;
}
export async function latestSourceSnapshot(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown> | null> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const snapshot = await db.selectFrom('source_snapshots')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'digest', 'file_count', 'byte_count', 'origin', 'repository_ref', 'created_at','proposal_json'])
    .executeTakeFirst();
  if (!snapshot) return null;
  const candidates = (await db.selectFrom('discovered_candidates')
    .where('snapshot_id', '=', snapshot.id)
    .orderBy('file', 'asc')
    .orderBy('line', 'asc')
    .select(['id', 'kind', 'method', 'path', 'file', 'line', 'classification', 'engine', 'detail'])
    .limit(500)
    .execute()) as unknown as Record<string, unknown>[];
  const project = await db.selectFrom('projects').where('id', '=', projectId).select(['onboarding_step']).executeTakeFirst();
  const {proposal_json, ...metadata}=snapshot;
  let proposal:OnboardingProposal|null=null;
  try {
    const parsed=proposal_json?JSON.parse(proposal_json) as OnboardingProposal:null;
    if (parsed?.revisionDigest===metadata.digest && parsed.reviewState==='draft' && parsed.bindingDraft.consent===false) proposal=parsed;
  } catch { /* corrupted optional proposal never supplies an approval */ }
  return { ...metadata, onboarding_step: project?.onboarding_step ?? null, candidates, proposal };
}

/** List all source snapshots for a project (newest first), used to populate
 *  distinct reference/candidate revision selectors for a release comparison.
 *  Each entry carries id, digest, file_count, byte_count, origin and created_at
 *  so the UI can show revision/timestamp/branch/evidence status per selector.
 *  Branch is not persisted on source_snapshots; digest (short form) serves as
 *  the revision identity until a migration adds a revision/branch column. */
export async function listSourceSnapshots(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Array<Record<string, unknown>>> {
  await requireProjectMembership(db, actor.user.id, projectId);
  return db.selectFrom('source_snapshots')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'digest', 'file_count', 'byte_count', 'origin', 'repository_ref', 'created_at'])
    .execute();
}
