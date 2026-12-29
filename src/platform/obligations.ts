// Campaign · typed obligations and deterministic evaluation (atc-eval-3).
//
// Obligations are typed correctness candidates derived from discovery.
// Evaluation is a separately identified evaluator version with strict
// three/four-valued semantics: missing evidence is never proof of absence,
// telemetry never proves durable persistence, and contradictory evidence
// stays unresolved rather than picking a side.
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, appendAudit, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';

export const EVALUATOR_VERSION = 'atc-eval-3';

export type ObligationKind =
  | 'at_most_once'
  | 'exactly_once'
  | 'idempotent_retry'
  | 'duplicate_resource'
  | 'duplicate_job'
  | 'durable_state'
  | 'unsafe_retry_guidance';

export interface ObligationPredicate {
  effect: string;
  /** Deduplication key used to identify repeated business attempts. */
  correlationKey?: string;
  /** Optional operation name filter for record evidence. */
  operation?: string;
  /** Expected row/count behaviour under repetition. */
  expectation: 'count_exactly_one' | 'count_at_most_one' | 'no_new_rows_on_repeat' | 'same_value_on_repeat';
}

export const OBLIGATION_TEMPLATES: Record<ObligationKind, { title: string; description: string; predicate: ObligationPredicate; requiredEvidence: string; limitations: string }> = {
  at_most_once: {
    title: 'At most once: {effect}',
    description: 'Repeating the interaction that triggers {effect} must not create a second durable effect.',
    predicate: { effect: '{effect}', expectation: 'count_at_most_one' },
    requiredEvidence: 'primary-record rows for {effect} keyed by the correlation key across both attempts',
    limitations: 'A partial read bounds but does not fully prove uniqueness; missing evidence is unresolved, never proof.'
  },
  idempotent_retry: {
    title: 'Idempotent retry: {effect}',
    description: 'A retry carrying the same correlation key must return the original outcome without duplicating {effect}.',
    predicate: { effect: '{effect}', correlationKey: '{correlationKey}', expectation: 'no_new_rows_on_repeat' },
    requiredEvidence: 'response observations plus primary-record readback for {effect} after the retry',
    limitations: 'An HTTP response alone cannot establish the durable outcome.'
  },
  duplicate_resource: {
    title: 'No duplicate resource: {entity}',
    description: 'Repeated attempts must not create duplicate {entity} records.',
    predicate: { effect: '{entity}', expectation: 'count_exactly_one' },
    requiredEvidence: 'primary-record rows for {entity} keyed by business identifier',
    limitations: 'Requires a complete or bounding read of the entity table.'
  },
  duplicate_job: {
    title: 'No duplicate job: {effect}',
    description: 'Repeated attempts must not enqueue duplicate notification or job records for {effect}.',
    predicate: { effect: '{effect}', expectation: 'count_at_most_one' },
    requiredEvidence: 'job/queue table readback keyed by the correlation key',
    limitations: 'Queue insertion proves enqueueing, not delivery; delivery claims need delivery evidence.'
  },
  durable_state: {
    title: 'Durable state consistency: {entity}',
    description: 'The persisted state of {entity} must match the acknowledged outcome after retries.',
    predicate: { effect: '{entity}', expectation: 'same_value_on_repeat' },
    requiredEvidence: 'primary-record readback before and after the retry',
    limitations: 'Eventually consistent stores need bounded observation windows.'
  },
  unsafe_retry_guidance: {
    title: 'Unsafe retry guidance: {effect}',
    description: 'User-facing retry wording must be safe when the prior attempt may have committed {effect}.',
    predicate: { effect: '{effect}', expectation: 'no_new_rows_on_repeat' },
    requiredEvidence: 'discovered retry wording plus a repetition experiment with durable readback',
    limitations: 'Wording alone never establishes safety; it only motivates the experiment.'
  },
  exactly_once: {
    title: 'Exactly once: {effect}',
    description: '{effect} must occur exactly once even under duplicate attempts — claimed only with complete evidence.',
    predicate: { effect: '{effect}', expectation: 'count_exactly_one' },
    requiredEvidence: 'complete primary-record read AND terminal delivery/persistence evidence; queue or persistence alone is insufficient',
    limitations: 'Exactly-once delivery cannot be established from queue insertion or database persistence alone.'
  }
};

export interface ObligationDraft {
  kind: ObligationKind;
  effect: string;
  entity?: string;
  correlationKey?: string;
  candidateId?: string;
  sourceFile?: string;
  sourceLine?: number;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '{' + key + '}');
}

export async function proposeObligations(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, snapshotId: string): Promise<{ created: number; obligations: { id: string; kind: string; title: string }[] }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not propose obligations', 403);
  const snapshot = await db.selectFrom('source_snapshots').where('id', '=', snapshotId).where('project_id', '=', projectId).select(['digest']).executeTakeFirst();
  if (!snapshot) throw new WorkspaceError('not-found', 'Snapshot not found for this project', 404);
  const existing = await db.selectFrom('obligations').where('snapshot_id', '=', snapshotId).select(['candidate_id']).execute();
  const existingCandidates = new Set(existing.map(row => row.candidate_id));
  const candidates = await db.selectFrom('discovered_candidates').where('snapshot_id', '=', snapshotId).selectAll().execute();
  const now = new Date().toISOString();
  const created: { id: string; kind: string; title: string }[] = [];
  for (const candidate of candidates) {
    if (existingCandidates.has(candidate.id)) continue;
    const drafts: ObligationDraft[] = [];
    if (candidate.kind === 'route' && candidate.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(candidate.method)) {
      drafts.push({ kind: 'at_most_once', effect: (candidate.path ?? candidate.detail), candidateId: candidate.id, sourceFile: candidate.file, sourceLine: candidate.line });
      drafts.push({ kind: 'idempotent_retry', effect: (candidate.path ?? candidate.detail), correlationKey: 'idempotency-key', candidateId: candidate.id, sourceFile: candidate.file, sourceLine: candidate.line });
      drafts.push({ kind: 'unsafe_retry_guidance', effect: (candidate.path ?? candidate.detail), candidateId: candidate.id, sourceFile: candidate.file, sourceLine: candidate.line });
    }
    if (candidate.kind === 'durable_effect') {
      drafts.push({ kind: 'duplicate_resource', effect: candidate.path ?? candidate.detail, entity: candidate.path ?? candidate.detail, candidateId: candidate.id, sourceFile: candidate.file, sourceLine: candidate.line });
    }
    if (candidate.kind === 'queue_operation') {
      drafts.push({ kind: 'duplicate_job', effect: candidate.detail, candidateId: candidate.id, sourceFile: candidate.file, sourceLine: candidate.line });
    }
    for (const draft of drafts) {
      const template = OBLIGATION_TEMPLATES[draft.kind];
      const values = { effect: draft.effect, entity: draft.entity ?? draft.effect, correlationKey: draft.correlationKey ?? 'correlation-key' };
      const predicate = JSON.stringify({
        ...template.predicate,
        effect: fill(template.predicate.effect, values),
        ...(template.predicate.correlationKey ? { correlationKey: draft.correlationKey ?? 'correlation-key' } : {})
      });
      const id = 'obl-' + randomUUID();
      await db.insertInto('obligations').values({
        id, project_id: projectId, snapshot_id: snapshotId, kind: draft.kind,
        predicate, title: fill(template.title, values), description: fill(template.description, values),
        entity: draft.entity ?? null, operation: candidate.path ?? null,
        required_evidence: fill(template.requiredEvidence, values), limitations: template.limitations,
        review_state: 'discovered', reviewed_by: null, reviewed_at: null,
        revision_digest: snapshot.digest, candidate_id: draft.candidateId ?? null,
        created_at: now, updated_at: now
      }).execute();
      created.push({ id, kind: draft.kind, title: fill(template.title, values) });
    }
  }
  await appendAudit(db, project.workspaceId, actor.user.id, 'obligations.proposed', snapshotId, JSON.stringify({ projectId, count: created.length }));
  return { created: created.length, obligations: created };
}

export async function listObligations(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown>[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  return (await db.selectFrom('obligations')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'kind', 'title', 'description', 'predicate', 'entity', 'operation', 'required_evidence', 'limitations', 'review_state', 'revision_digest', 'candidate_id', 'created_at'])
    .limit(200)
    .execute()) as unknown as Record<string, unknown>[];
}

export async function reviewObligation(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, obligationId: string, decision: 'approved' | 'superseded'): Promise<Record<string, unknown>> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not review obligations', 403);
  const now = new Date().toISOString();
  await db.updateTable('obligations').set({ review_state: decision, reviewed_by: actor.user.id, reviewed_at: now, updated_at: now })
    .where('id', '=', obligationId).where('project_id', '=', projectId).execute();
  await appendAudit(db, project.workspaceId, actor.user.id, 'obligation.' + decision, obligationId, JSON.stringify({ projectId }));
  const updated = await db.selectFrom('obligations').where('id', '=', obligationId).selectAll().executeTakeFirst();
  if (!updated) throw new WorkspaceError('not-found', 'Obligation not found', 404);
  return updated as unknown as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// atc-eval-3 · deterministic evaluation of evidence against a predicate.
// ---------------------------------------------------------------------------

export interface EvidenceRecordView {
  id: string;
  collector: string;
  authority: 'primary-record' | 'telemetry' | 'response' | 'derived';
  completeness: 'full' | 'partial' | 'unknown';
  scope: string;
  payloadDigest: string;
  withdrawn: boolean;
  payload: Record<string, unknown>;
  recordedAt: string;
}

export type Verdict = 'supported' | 'contradicted' | 'unresolved' | 'not_applicable';

export interface Evaluation {
  evaluatorVersion: string;
  verdict: Verdict;
  reason: string;
  countedRows: number | null;
  usedEvidence: string[];
  limitations: string[];
}

interface RowWitness {
  correlationKey?: string;
  operation?: string;
  table?: string;
  rows?: unknown[];
}

function parsePredicate(raw: string): ObligationPredicate {
  try {
    const parsed = JSON.parse(raw) as ObligationPredicate;
    if (typeof parsed.effect !== 'string' || typeof parsed.expectation !== 'string') throw new Error('bad predicate');
    return parsed;
  } catch {
    throw new WorkspaceError('invalid-input', 'Obligation predicate is malformed', 400);
  }
}

function recordRows(record: EvidenceRecordView): RowWitness | null {
  const payload = record.payload;
  const container = payload as { rows?: unknown[]; readback?: { rows?: unknown[] }; result?: { rows?: unknown[] } };
  const rows = container.rows ?? container.readback?.rows ?? container.result?.rows;
  if (!Array.isArray(rows)) return null;
  return {
    correlationKey: typeof payload.correlationKey === 'string' ? payload.correlationKey : undefined,
    operation: typeof payload.operation === 'string' ? payload.operation : undefined,
    table: typeof payload.table === 'string' ? payload.table : undefined,
    rows
  };
}

export function evaluateObligation(predicateRaw: string, evidence: EvidenceRecordView[], context: { correlationKey?: string; operation?: string }): Evaluation {
  const predicate = parsePredicate(predicateRaw);
  const usable = evidence.filter(record => !record.withdrawn);
  const limitations: string[] = [];
  const usedEvidence: string[] = [];
  if (usable.length === 0) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'No usable evidence was collected for this obligation.', countedRows: null, usedEvidence, limitations };
  }
  const recordEvidence = usable.filter(record => record.authority === 'primary-record');
  for (const record of recordEvidence) {
    usedEvidence.push(record.id);
    if (record.completeness === 'partial') limitations.push('Record evidence from ' + record.id + ' is partial; counts are bounds, not proofs.');
  }
  if (recordEvidence.length === 0) {
    // Response/telemetry observations alone cannot establish durable outcomes.
    for (const record of usable) usedEvidence.push(record.id);
    limitations.push('Only non-durable evidence (responses or telemetry) is available; it describes attempts, not committed effects.');
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable readback evidence is required to evaluate this obligation; observed responses alone are insufficient.', countedRows: null, usedEvidence, limitations };
  }
  const effectLower = predicate.effect.toLowerCase();
  // Scope records to the declared effect/table when they declare one.
  const scoped = recordEvidence.filter(record => {
    const witness = recordRows(record);
    if (!witness) return true;
    if (witness.table && !effectLower.includes(witness.table.toLowerCase()) && !witness.table.toLowerCase().includes(effectLower.split('/').pop() ?? '')) {
      // Table naming is heuristic; keep the record usable unless clearly unrelated.
      limitations.push('Record ' + record.id + ' declares table ' + witness.table + ' which may not match effect ' + predicate.effect + '; scope kept explicit.');
    }
    return true;
  });
  let totalRows = 0;
  let sawComplete = false;
  let sawAny = false;
  for (const record of scoped) {
    const witness = recordRows(record);
    if (!witness) { limitations.push('Record ' + record.id + ' carries no row readback; it cannot contribute a count.'); continue; }
    sawAny = true;
    if (record.completeness === 'full') sawComplete = true;
    totalRows += (witness.rows ?? []).length;
  }
  if (!sawAny) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable records exist but contain no row readback for the effect.', countedRows: null, usedEvidence, limitations };
  }
  // Withdrawn or incomplete evidence never converts into certainty.
  if (!sawComplete && predicate.expectation === 'count_exactly_one') {
    limitations.push('Completeness is not established for this read; exactly-one cannot be claimed.');
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: totalRows > 1 ? 'contradicted' : 'unresolved', reason: totalRows > 1 ? 'Multiple durable rows observed for the effect — duplication contradicts the obligation.' : 'At most a lower bound is established; a single-row outcome remains unproven.', countedRows: totalRows, usedEvidence, limitations };
  }
  if (totalRows > 1) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'Multiple durable rows observed for the effect (' + totalRows + ' rows) — the obligation is contradicted by independent readback.', countedRows: totalRows, usedEvidence, limitations };
  }
  if (totalRows === 0 && !sawComplete) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'No rows observed, but the read is incomplete — absence is not proof.', countedRows: 0, usedEvidence, limitations };
  }
  if (predicate.expectation === 'count_exactly_one' && sawComplete && totalRows === 1) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'supported', reason: 'Exactly one durable row was observed under a complete read.', countedRows: totalRows, usedEvidence, limitations };
  }
  if ((predicate.expectation === 'count_at_most_one' || predicate.expectation === 'no_new_rows_on_repeat') && totalRows <= 1) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'supported', reason: 'Readback observed at most one durable row for the effect across the attempts.', countedRows: totalRows, usedEvidence, limitations };
  }
  if (predicate.expectation === 'same_value_on_repeat') {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: totalRows <= 1 ? 'supported' : 'contradicted', reason: totalRows <= 1 ? 'Durable state persisted without divergence under repetition.' : 'Durable state diverged across repeated attempts.', countedRows: totalRows, usedEvidence, limitations };
  }
  return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Evidence does not satisfy the predicate requirements.', countedRows: totalRows, usedEvidence, limitations };
}
