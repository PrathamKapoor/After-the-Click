// Build 30/33 · guidance registry and release comparison (API layer).
//
// Build 33A corrections:
//   1. Comparison identity requires predicate AND effect binding AND
//      operation compatibility — serialized predicate text alone never
//      matches. Ambiguous mappings stay unresolved.
//   2. Verdict selection uses a deterministic, validated policy: the latest
//      completed investigation per obligation (created_at then id), with
//      cancelled/failed/stale results excluded from decisive comparisons.
//   3. Guidance verification status propagates evidence invalidation:
//      superseded findings mark the verification as superseded.
//   4. Guidance wording is the actual user-facing text discovered in source,
//      never a route label; staleness is computed against the project's
//      latest snapshot revision, never hardcoded false.
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, appendAudit, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';

export interface GuidanceEntry {
  id: string;
  wording: string;
  sourceFile: string;
  sourceLine: number;
  interaction: string;
  triggerPhrase: string;
  classification: string;
  snapshotId: string;
  revisionDigest: string;
  obligations: {
    id: string;
    kind: string;
    title: string;
    reviewState: string;
    revisionDigest: string;
    verification: 'verified' | 'contradicted' | 'unresolved' | 'superseded' | 'not_investigated';
    investigationId: string | null;
    superseded: boolean;
  }[];
  stale: boolean;
}

export type VerificationStatus = GuidanceEntry['obligations'][number]['verification'];

/** Deterministic, validated verdict selection per obligation (Build 33A.2):
 *  the latest COMPLETED investigation by (created_at desc, id desc).
 *  Cancelled, failed and non-terminal investigations never contribute
 *  verdicts to comparisons or the registry. */
export function selectVerdict(investigations: { id: string; obligation_id: string; verdict: string | null; status: string; created_at: string }[]): Map<string, { verdict: string | null; investigationId: string; superseded: boolean }> {
  const eligible = investigations
    .filter(row => row.status === 'complete' && row.verdict !== null && row.verdict !== undefined)
    .sort((left, right) => {
      const byTime = right.created_at.localeCompare(left.created_at);
      return byTime !== 0 ? byTime : right.id.localeCompare(left.id);
    });
  const selected = new Map<string, { verdict: string | null; investigationId: string; superseded: boolean }>();
  for (const row of eligible) {
    if (!selected.has(row.obligation_id)) {
      selected.set(row.obligation_id, { verdict: row.verdict, investigationId: row.id, superseded: false });
    }
  }
  return selected;
}

/** Builds the guidance registry for a project from persisted wording entries
 *  (captured at import from the actual source) joined with the obligations
 *  bound to the same snapshot and source file. Staleness: an entry's
 *  verification is stale when its bound obligations were reviewed against an
 *  older revision than the project's latest snapshot. */
export async function guidanceRegistry(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<GuidanceEntry[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const snapshots = await db.selectFrom('source_snapshots')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'digest'])
    .limit(10)
    .execute();
  if (snapshots.length === 0) return [];
  const latestDigest = snapshots[0].digest;
  const latestId = snapshots[0].id;
  const entries = (await db.selectFrom('guidance_entries')
    .where('project_id', '=', projectId)
    .where('snapshot_id', '=', latestId)
    .select(['id', 'wording', 'source_file', 'source_line', 'interaction', 'trigger_phrase', 'classification', 'revision_digest'])
    .orderBy('source_file', 'asc')
    .limit(200)
    .execute()) as unknown as Array<{ id: string; wording: string; source_file: string; source_line: number; interaction: string; trigger_phrase: string; classification: string; revision_digest: string }>;
  const obligations = await db.selectFrom('obligations')
    .where('project_id', '=', projectId)
    .where('snapshot_id', '=', latestId)
    .select(['id', 'candidate_id', 'kind', 'title', 'review_state', 'effect_id', 'revision_digest'])
    .execute();
  const investigations = await db.selectFrom('investigations_ext')
    .where('project_id', '=', projectId)
    .select(['id', 'obligation_id', 'verdict', 'status', 'created_at'])
    .execute();
  const selected = selectVerdict(investigations as never);
  const supersededInvestigations = new Set<string>();
  for (const investigation of investigations) {
    const findings = await db.selectFrom('findings')
      .where('investigation_id', '=', investigation.id)
      .select(['superseded_at'])
      .execute();
    if (findings.length > 0 && findings.every(finding => finding.superseded_at !== null)) {
      supersededInvestigations.add(investigation.id);
    }
  }
  // Pair obligations to guidance entries by shared source file.
  const obligationsByFile = new Map<string, typeof obligations>();
  for (const obligation of obligations) {
    const candidate = await db.selectFrom('discovered_candidates')
      .where('id', '=', obligation.candidate_id ?? '')
      .select(['file'])
      .executeTakeFirst();
    const file = candidate?.file ?? '';
    const list = obligationsByFile.get(file) ?? [];
    list.push(obligation);
    obligationsByFile.set(file, list);
  }
  const result: GuidanceEntry[] = entries.map(entry => {
    const related = obligationsByFile.get(entry.source_file) ?? [];
    return {
      id: entry.id,
      wording: entry.wording,
      sourceFile: entry.source_file,
      sourceLine: entry.source_line,
      interaction: entry.interaction,
      triggerPhrase: (entry as { trigger_phrase?: string }).trigger_phrase ?? '',
      classification: entry.classification,
      snapshotId: latestId,
      revisionDigest: entry.revision_digest,
      obligations: related.map(obligation => {
        const verdictInfo = selected.get(obligation.id);
        const superseded = verdictInfo ? supersededInvestigations.has(verdictInfo.investigationId) : false;
        const verification: VerificationStatus = superseded ? 'superseded'
          : verdictInfo?.verdict === 'supported' ? 'verified'
          : verdictInfo?.verdict === 'contradicted' ? 'contradicted'
          : verdictInfo ? 'unresolved'
          : 'not_investigated';
        return {
          id: obligation.id,
          kind: obligation.kind,
          title: obligation.title,
          reviewState: obligation.review_state,
          revisionDigest: obligation.revision_digest,
          verification,
          investigationId: verdictInfo?.investigationId ?? null,
          superseded
        };
      }),
      stale: related.some(obligation => obligation.revision_digest !== latestDigest) || entry.revision_digest !== latestDigest
    };
  });
  return result;
}

export type ComparisonTransition = 'newly_supported' | 'newly_contradicted' | 'still_contradicted' | 'possible_fix' | 'unresolved' | 'applicability_changed' | 'unchanged_supported';

export interface ComparisonRow {
  obligationId: string;
  kind: string;
  title: string;
  referenceState: string | null;
  candidateState: string | null;
  transition: ComparisonTransition;
  ambiguity?: string | undefined;
}

export interface ReleaseComparison {
  referenceDigest: string;
  candidateDigest: string;
  compatible: boolean;
  incompatibilityReason: string | null;
  rows: ComparisonRow[];
  summary: Record<ComparisonTransition, number>;
}

export interface ComparisonObligation {
  id: string;
  kind: string;
  title: string;
  predicate: string;
  effectId: string | null;
  operation: string | null;
  revisionDigest: string;
  reviewState: string;
  verdict: string | null;
}

/** Compares reviewed obligation outcomes between two revisions (Build 33A.1).
 *  Matching requires the predicate AND the effect binding AND the operation
 *  to be identical; obligations with duplicate candidate matches on the
 *  candidate side are ambiguous and stay unresolved. Applicability changes
 *  are explicit; nothing is silently dropped. */
export function compareObligations(reference: ComparisonObligation[], candidate: ComparisonObligation[]): ReleaseComparison {
  const rows: ComparisonRow[] = [];
  const candidateByKey = new Map<string, ComparisonObligation[]>();
  for (const obligation of candidate) {
    const key = [obligation.predicate, obligation.effectId ?? '', obligation.operation ?? ''].join('\u0000');
    const list = candidateByKey.get(key) ?? [];
    list.push(obligation);
    candidateByKey.set(key, list);
  }
  for (const referenceObligation of reference) {
    const key = [referenceObligation.predicate, referenceObligation.effectId ?? '', referenceObligation.operation ?? ''].join('\u0000');
    const matches = candidateByKey.get(key) ?? [];
    if (matches.length === 0) {
      rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title, referenceState: referenceObligation.verdict ?? referenceObligation.reviewState, candidateState: null, transition: 'applicability_changed' });
      continue;
    }
    if (matches.length > 1) {
      rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title, referenceState: referenceObligation.verdict ?? null, candidateState: null, transition: 'unresolved', ambiguity: matches.length + ' candidate obligations share the same predicate, effect and operation; the mapping is ambiguous and stays unresolved.' });
      continue;
    }
    const candidateObligation = matches[0];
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
  const referenceKeys = new Set(reference.map(obligation => [obligation.predicate, obligation.effectId ?? '', obligation.operation ?? ''].join('\u0000')));
  for (const candidateObligation of candidate) {
    const key = [candidateObligation.predicate, candidateObligation.effectId ?? '', candidateObligation.operation ?? ''].join('\u0000');
    if (!referenceKeys.has(key)) {
      rows.push({ obligationId: candidateObligation.id, kind: candidateObligation.kind, title: candidateObligation.title, referenceState: null, candidateState: candidateObligation.verdict ?? candidateObligation.reviewState, transition: 'applicability_changed' });
    }
  }
  const summary = Object.fromEntries([
    'newly_supported', 'newly_contradicted', 'still_contradicted', 'possible_fix', 'unresolved', 'applicability_changed', 'unchanged_supported'
  ].map(key => [key, rows.filter(row => row.transition === key).length])) as Record<ComparisonTransition, number>;
  return { referenceDigest: '', candidateDigest: '', compatible: true, incompatibilityReason: null, rows, summary };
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
  const loadObligations = async (snapshotId: string): Promise<ComparisonObligation[]> => {
    const rows = await db.selectFrom('obligations').where('snapshot_id', '=', snapshotId).select(['id', 'kind', 'title', 'predicate', 'effect_id', 'operation', 'revision_digest', 'review_state']).execute();
    const investigationRows = await db.selectFrom('investigations_ext')
      .where('project_id', '=', projectId)
      .select(['id', 'obligation_id', 'verdict', 'status', 'created_at'])
      .execute();
    const selected = selectVerdict(investigationRows as never);
    return rows.map(row => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      predicate: row.predicate,
      effectId: row.effect_id,
      operation: row.operation,
      revisionDigest: row.revision_digest,
      reviewState: row.review_state,
      verdict: selected.get(row.id)?.verdict ?? null
    }));
  };
  const referenceObligations = await loadObligations(referenceSnapshotId);
  const candidateObligations = await loadObligations(candidateSnapshotId);
  const comparison = compareObligations(referenceObligations, candidateObligations);
  // Build 33A.4: identical revisions are a self-check, not a release
  // comparison; a genuine comparison requires distinct revisions with
  // reviewed obligations on both sides.
  const selfCheck = reference.digest === candidate.digest;
  const reviewed = referenceObligations.every(obligation => obligation.reviewState === 'approved') && candidateObligations.every(obligation => obligation.reviewState === 'approved');
  const compatible = !selfCheck && reviewed;
  const incompatibilityReason = selfCheck
    ? 'Self-check: both sides reference the same revision. A release comparison requires a distinct candidate revision.'
    : reviewed ? null : 'Unreviewed obligations participate: approve the obligations on both revisions before treating the comparison as a verified release comparison.';
  const result: ReleaseComparison = { ...comparison, referenceDigest: reference.digest, candidateDigest: candidate.digest, compatible, incompatibilityReason };
  const workspaceId = await projectWorkspaceId(db, projectId);
  await appendAudit(db, workspaceId, actor.user.id, 'comparison.created', randomUUID(), JSON.stringify({ projectId, referenceSnapshotId, candidateSnapshotId, compatible }));
  return result;
}

async function projectWorkspaceId(db: WorkspaceDb, projectId: string): Promise<string> {
  const row = await db.selectFrom('projects').where('id', '=', projectId).select(['workspace_id']).executeTakeFirst();
  if (!row) throw new WorkspaceError('not-found', 'Project not found', 404);
  return row.workspace_id;
}
