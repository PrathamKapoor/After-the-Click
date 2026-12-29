// Build 30 · guidance registry and release comparison (API layer).
//
// Guidance entries are the user-facing promises discovered in source,
// joined with their reviewed obligations, effect mappings and verification
// status. Release comparison reuses the obligation set of two snapshots and
// reports per-obligation transitions; unrelated executions are never
// presented as release verification.
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, appendAudit, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';

export interface GuidanceEntry {
  id: string;
  wording: string;
  kind: string;
  file: string;
  line: number;
  classification: string;
  snapshotId: string;
  revisionDigest: string;
  obligations: {
    id: string;
    kind: string;
    title: string;
    reviewState: string;
    verdict: string | null;
    investigationId: string | null;
  }[];
  stale: boolean;
}

const RETRY_WORDING = /try again|retry|please resubmit|try once more/i;

/** Builds the guidance registry for a project: discovered client-facing
 *  wording candidates joined with the obligations bound to their snapshot. */
export async function guidanceRegistry(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<GuidanceEntry[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const snapshots = await db.selectFrom('source_snapshots')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'digest'])
    .limit(10)
    .execute();
  if (snapshots.length === 0) return [];
  const latest = snapshots[0];
  const candidates = await db.selectFrom('discovered_candidates')
    .where('snapshot_id', '=', latest.id)
    .where(eb => eb.or([
      eb('kind', '=', 'client_call'),
      eb('kind', '=', 'route')
    ]))
    .orderBy('file', 'asc')
    .select(['id', 'kind', 'detail', 'path', 'method', 'file', 'line', 'classification'])
    .limit(400)
    .execute();
  const obligations = await db.selectFrom('obligations')
    .where('project_id', '=', projectId)
    .where('snapshot_id', '=', latest.id)
    .select(['id', 'candidate_id', 'kind', 'title', 'review_state', 'effect_id'])
    .execute();
  const investigations = await db.selectFrom('investigations_ext')
    .where('project_id', '=', projectId)
    .select(['id', 'obligation_id', 'verdict', 'status'])
    .execute();
  const byCandidate = new Map<string, typeof obligations>();
  for (const obligation of obligations) {
    const key = obligation.candidate_id ?? '';
    const list = byCandidate.get(key) ?? [];
    list.push(obligation);
    byCandidate.set(key, list);
  }
  const verdictByObligation = new Map<string, { verdict: string | null; investigationId: string }>();
  for (const investigation of investigations) {
    if (investigation.verdict) verdictByObligation.set(investigation.obligation_id, { verdict: investigation.verdict, investigationId: investigation.id });
  }
  const entries: GuidanceEntry[] = [];
  for (const candidate of candidates) {
    const bound = byCandidate.get(candidate.id) ?? [];
    const wordingCandidate = candidate.detail ?? '';
    const isGuidance = RETRY_WORDING.test(wordingCandidate) || bound.length > 0;
    if (!isGuidance) continue;
    entries.push({
      id: candidate.id,
      wording: candidate.path ? (candidate.method ? candidate.method + ' ' + candidate.path : candidate.path) : wordingCandidate,
      kind: candidate.kind,
      file: candidate.file,
      line: candidate.line,
      classification: candidate.classification,
      snapshotId: latest.id,
      revisionDigest: latest.digest,
      obligations: bound.map(obligation => ({
        id: obligation.id,
        kind: obligation.kind,
        title: obligation.title,
        reviewState: obligation.review_state,
        verdict: verdictByObligation.get(obligation.id)?.verdict ?? null,
        investigationId: verdictByObligation.get(obligation.id)?.investigationId ?? null
      })),
      stale: false
    });
  }
  return entries;
}

export type ComparisonTransition = 'newly_supported' | 'newly_contradicted' | 'still_contradicted' | 'possible_fix' | 'unresolved' | 'applicability_changed' | 'unchanged_supported';

export interface ComparisonRow {
  obligationId: string;
  kind: string;
  title: string;
  referenceState: string | null;
  candidateState: string | null;
  transition: ComparisonTransition;
}

export interface ReleaseComparison {
  referenceDigest: string;
  candidateDigest: string;
  rows: ComparisonRow[];
  summary: Record<ComparisonTransition, number>;
}

/** Compares the reviewed obligation outcomes of two snapshots. Only
 *  obligations present in BOTH snapshots with the same predicate identity
 *  are compared; obligations unique to one side are reported as
 *  applicability changes, never silently dropped. */
export function compareObligations(
  reference: { id: string; kind: string; title: string; predicate: string; reviewState: string; verdict: string | null }[],
  candidate: { id: string; kind: string; title: string; predicate: string; reviewState: string; verdict: string | null }[]
): ReleaseComparison {
  const rows: ComparisonRow[] = [];
  const candidateByPredicate = new Map<string, typeof candidate>();
  for (const obligation of candidate) {
    const list = candidateByPredicate.get(obligation.predicate) ?? [];
    list.push(obligation);
    candidateByPredicate.set(obligation.predicate, list);
  }
  for (const referenceObligation of reference) {
    const matches = candidateByPredicate.get(referenceObligation.predicate) ?? [];
    const candidateObligation = matches[0];
    if (!candidateObligation) {
      rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title, referenceState: referenceObligation.verdict ?? referenceObligation.reviewState, candidateState: null, transition: 'applicability_changed' });
      continue;
    }
    const referenceState = referenceObligation.verdict ?? null;
    const candidateState = candidateObligation.verdict ?? null;
    let transition: ComparisonTransition;
    if (referenceState === candidateState) {
      transition = referenceState === 'contradicted' ? 'still_contradicted' : referenceState === 'supported' ? 'unchanged_supported' : 'unresolved';
    } else if (referenceState === 'contradicted' && candidateState === 'supported') {
      transition = 'possible_fix';
    } else if (referenceState !== 'contradicted' && candidateState === 'contradicted') {
      transition = 'newly_contradicted';
    } else if (referenceState !== 'supported' && candidateState === 'supported') {
      transition = 'newly_supported';
    } else {
      transition = 'unresolved';
    }
    rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title, referenceState, candidateState, transition });
  }
  for (const candidateObligation of candidate) {
    if (!reference.some(referenceObligation => referenceObligation.predicate === candidateObligation.predicate)) {
      rows.push({ obligationId: candidateObligation.id, kind: candidateObligation.kind, title: candidateObligation.title, referenceState: null, candidateState: candidateObligation.verdict ?? candidateObligation.reviewState, transition: 'applicability_changed' });
    }
  }
  const summary = Object.fromEntries([
    'newly_supported', 'newly_contradicted', 'still_contradicted', 'possible_fix', 'unresolved', 'applicability_changed', 'unchanged_supported'
  ].map(key => [key, rows.filter(row => row.transition === key).length])) as Record<ComparisonTransition, number>;
  return { referenceDigest: '', candidateDigest: '', rows, summary };
}

export async function compareProjectSnapshots(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, referenceSnapshotId: string, candidateSnapshotId: string): Promise<ReleaseComparison> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const snapshots = await db.selectFrom('source_snapshots')
    .where('project_id', '=', projectId)
    .where('id', 'in', [referenceSnapshotId, candidateSnapshotId])
    .selectAll()
    .execute();
  const reference = snapshots.find(snapshot => snapshot.id === referenceSnapshotId);
  const candidate = snapshots.find(snapshot => snapshot.id === candidateSnapshotId);
  if (!reference || !candidate) throw new WorkspaceError('not-found', 'Both snapshots must belong to the project', 404);
  const referenceObligations = (await db.selectFrom('obligations').where('snapshot_id', '=', referenceSnapshotId).select(['id', 'kind', 'title', 'predicate', 'review_state']).execute()) as unknown as { id: string; kind: string; title: string; predicate: string; reviewState: string; verdict: string | null }[];
  const candidateObligations = (await db.selectFrom('obligations').where('snapshot_id', '=', candidateSnapshotId).select(['id', 'kind', 'title', 'predicate', 'review_state']).execute()) as unknown as { id: string; kind: string; title: string; predicate: string; reviewState: string; verdict: string | null }[];
  // Verdicts come from investigations bound to each snapshot's obligations.
  const verdicts = await db.selectFrom('investigations_ext')
    .where('project_id', '=', projectId)
    .select(['obligation_id', 'verdict'])
    .execute();
  const verdictByObligation = new Map(verdicts.map(row => [row.obligation_id, row.verdict]));
  for (const obligation of referenceObligations) obligation.verdict = verdictByObligation.get(obligation.id) ?? null;
  for (const obligation of candidateObligations) obligation.verdict = verdictByObligation.get(obligation.id) ?? null;
  const comparison = compareObligations(referenceObligations, candidateObligations);
  const result: ReleaseComparison = { ...comparison, referenceDigest: reference.digest, candidateDigest: candidate.digest };
  const workspaceId = await projectWorkspaceId(db, projectId);
  await appendAudit(db, workspaceId, actor.user.id, 'comparison.created', randomUUID(), JSON.stringify({ projectId, referenceSnapshotId, candidateSnapshotId }));
  return result;
}

async function projectWorkspaceId(db: WorkspaceDb, projectId: string): Promise<string> {
  const row = await db.selectFrom('projects').where('id', '=', projectId).select(['workspace_id']).executeTakeFirst();
  if (!row) throw new WorkspaceError('not-found', 'Project not found', 404);
  return row.workspace_id;
}
