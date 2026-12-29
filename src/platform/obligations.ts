// Campaign · typed obligations and deterministic evaluation (atc-eval-5).
//
// Obligations are typed correctness candidates derived from discovery.
// Evaluation is a separately identified evaluator version with strict
// three/four-valued semantics: missing evidence is never proof of absence,
// telemetry never proves durable persistence, and contradictory evidence
// stays unresolved rather than picking a side.
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, appendAudit, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';

export const EVALUATOR_VERSION = 'atc-eval-5';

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
        effect_id: draft.candidateId ?? null,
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
// atc-eval-5 · deterministic evaluation of evidence against a predicate.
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
  /** Explicit effect binding declared by the collector. Evidence whose
   *  effect identity does not match the obligation is never usable. */
  effectId?: string | undefined;
}

export type Verdict = 'supported' | 'contradicted' | 'unresolved' | 'not_applicable';

interface RowWitness {
  correlationKey?: string;
  operation?: string;
  table?: string;
  rows?: Array<Record<string, unknown>>;
}

function parsePredicate(raw: string): ObligationPredicate {
  let parsed: ObligationPredicate;
  try {
    parsed = JSON.parse(raw) as ObligationPredicate;
  } catch {
    throw new WorkspaceError('invalid-input', 'Obligation predicate is malformed JSON', 400);
  }
  if (typeof parsed.effect !== 'string' || typeof parsed.expectation !== 'string') {
    throw new WorkspaceError('invalid-input', 'Obligation predicate is missing effect or expectation', 400);
  }
  const knownExpectations = ['count_exactly_one', 'count_at_most_one', 'no_new_rows_on_repeat', 'same_value_on_repeat'];
  if (!knownExpectations.includes(parsed.expectation)) {
    throw new WorkspaceError('invalid-input', 'Unknown predicate expectation: ' + String(parsed.expectation), 400);
  }
  return parsed;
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
    rows: rows.filter((row): row is Record<string, unknown> => row !== null && typeof row === 'object' && !Array.isArray(row))
  };
}

interface RecordObservation {
  recordId: string;
  scope: string;
  witness: RowWitness;
}

/** Deduplicates durable observations by record identity within each execution
 *  scope. Repeated observation of the same record counts once. Conflicting
 *  observations of the same record identity (same id, differing content)
 *  surface as conflicts that force unresolved. */
function collectObservations(records: EvidenceRecordView[]): { observations: RecordObservation[]; conflicts: string[] } {
  const byIdentity = new Map<string, RecordObservation[]>();
  const conflicts: string[] = [];
  for (const record of records) {
    const witness = recordRows(record);
    if (!witness) continue;
    for (const row of witness.rows ?? []) {
      const identity = typeof row.id === 'string' || typeof row.id === 'number' ? String(row.id) : null;
      if (identity === null) {
        // Rows without durable identity are distinct observations by position,
        // but they can never support uniqueness claims.
        const key = 'positional:' + record.id + ':' + (witness.rows ?? []).indexOf(row);
        byIdentity.set(key, [{ recordId: record.id, scope: record.scope, witness }]);
        continue;
      }
      const key = record.scope + '|' + identity;
      const existing = byIdentity.get(key);
      if (existing) {
        const first = existing[0].witness.rows?.find(row => String((row as Record<string, unknown>).id) === identity);
        if (first && JSON.stringify(first) !== JSON.stringify(row)) {
          conflicts.push('Record ' + identity + ' was observed with conflicting content in ' + existing[0].recordId + ' and ' + record.id + '.');
        }
        existing.push({ recordId: record.id, scope: record.scope, witness });
      } else {
        byIdentity.set(key, [{ recordId: record.id, scope: record.scope, witness }]);
      }
    }
  }
  const observations: RecordObservation[] = [];
  for (const [key, occurrences] of byIdentity) {
    observations.push({ recordId: occurrences[0].recordId, scope: key.split('|')[0], witness: occurrences[0].witness });
  }
  return { observations, conflicts };
}

export interface Evaluation {
  evaluatorVersion: string;
  verdict: Verdict;
  reason: string;
  countedRows: number | null;
  usedEvidence: string[];
  limitations: string[];
}

/** Evaluates an obligation against collected evidence (atc-eval-5).
 *
 *  Compatibility differences from atc-eval-4 (published, intentional):
 *   1. Strict execution scoping — the scope fallback was removed. A requested
 *      execution scope with no matching records yields unresolved with an
 *      explicit diagnostic; records from a different scope never decide.
 *   2. Correlation-key and operation validation — records whose declared
 *      correlation key or operation differ from the evaluation context are
 *      excluded as misattributed.
 *   3. Revision validation — a revision mismatch between context and
 *      obligation expectation is unresolved.
 *   4. Exactly-once distinguishes applicability: a complete zero-record read
 *      with an established trigger contradicts the claim; an unestablished
 *      trigger stays unresolved; an explicitly non-applicable trigger is
 *      not_applicable.
 *   5. Idempotent-retry requires the retry response outcome to be equivalent
 *      to the original outcome, not merely the presence of response evidence.
 *   6. Durable-state equality uses canonical comparison and validates the
 *      temporal ordering of the before/after observations when provided.
 *  The frozen v1/v2 evaluators and their datasets are untouched. */
export function evaluateObligation(predicateRaw: string, evidence: EvidenceRecordView[], context: { correlationKey?: string; operation?: string; correlationScope?: string; effectId?: string | undefined; triggerEstablished?: boolean | undefined; expectedRevisionDigest?: string | undefined; actualRevisionDigest?: string | undefined }): Evaluation {
  const predicate = parsePredicate(predicateRaw);
  const limitations: string[] = [];
  const usedEvidence: string[] = [];

  // ---- Revision validation ----
  if (context.expectedRevisionDigest && context.actualRevisionDigest && context.expectedRevisionDigest !== context.actualRevisionDigest) {
    return {
      evaluatorVersion: EVALUATOR_VERSION,
      verdict: 'unresolved',
      reason: 'The evidence was collected against a different application revision than the obligation binds; revision identity must match.',
      countedRows: null, usedEvidence, limitations
    };
  }

  // ---- Effect scope enforcement ----
  if (!context.effectId) {
    return {
      evaluatorVersion: EVALUATOR_VERSION,
      verdict: 'unresolved',
      reason: 'No reviewed effect binding is established for this obligation; evaluation refuses to guess which evidence applies.',
      countedRows: null, usedEvidence, limitations: ['Bind the obligation to an explicit effect identity and re-run the investigation.']
    };
  }
  const bound = evidence.filter(record => !record.withdrawn && record.effectId === context.effectId);
  const foreign = evidence.filter(record => !record.withdrawn && record.effectId !== undefined && record.effectId !== context.effectId);
  const unbound = evidence.filter(record => !record.withdrawn && record.effectId === undefined);
  if (foreign.length > 0) {
    limitations.push(foreign.length + ' evidence record(s) were excluded because they belong to a different effect binding.');
  }
  if (unbound.length > 0) {
    limitations.push(unbound.length + ' evidence record(s) declared no effect binding and cannot be attributed.');
  }
  if (bound.length === 0) {
    return {
      evaluatorVersion: EVALUATOR_VERSION,
      verdict: 'unresolved',
      reason: 'No evidence bound to effect "' + context.effectId + '" is available; evidence for other effects never substitutes for the bound effect.',
      countedRows: null, usedEvidence, limitations
    };
  }

  // ---- Authority separation: durable records vs attempts ----
  // Misattributed records: declared correlation key or operation differs from
  // the evaluation context. They are excluded with a diagnostic, never used.
  const misattributed: string[] = [];
  const attributed = bound.filter(record => {
    const payload = record.payload as { correlationKey?: unknown; operation?: unknown };
    if (context.correlationKey && typeof payload.correlationKey === 'string' && payload.correlationKey !== context.correlationKey) {
      misattributed.push(record.id + ' (correlation key ' + payload.correlationKey + ' ≠ ' + context.correlationKey + ')');
      return false;
    }
    if (context.operation && typeof payload.operation === 'string' && payload.operation !== context.operation) {
      misattributed.push(record.id + ' (operation ' + payload.operation + ' ≠ ' + context.operation + ')');
      return false;
    }
    return true;
  });
  if (misattributed.length > 0) {
    limitations.push('Excluded as misattributed: ' + misattributed.join('; ') + '.');
  }
  const recordEvidence = attributed.filter(record => record.authority === 'primary-record');
  const responseEvidence = attributed.filter(record => record.authority === 'response');
  for (const record of attributed) usedEvidence.push(record.id);
  if (recordEvidence.length === 0) {
    limitations.push('Only non-durable evidence (responses or telemetry) is available; it describes attempts, not committed effects.');
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable readback evidence bound to this effect is required; observed responses alone are insufficient.', countedRows: null, usedEvidence, limitations };
  }

  // ---- Record identity + observation windows (strict scoping) ----
  const scopes = [...new Set(recordEvidence.map(record => record.scope))];
  const selectedScope = context.correlationScope ?? scopes[0];
  const inScope = recordEvidence.filter(record => record.scope === selectedScope);
  if (inScope.length === 0) {
    // Build 24A: no scope fallback. An explicit scope mismatch is never
    // resolved by borrowing records collected under a different execution.
    return {
      evaluatorVersion: EVALUATOR_VERSION,
      verdict: 'unresolved',
      reason: 'Execution scope mismatch: no bound record was collected under execution scope "' + selectedScope + '" (collected scopes: ' + scopes.join(', ') + '). A decisive verdict from another scope is refused.',
      countedRows: null, usedEvidence, limitations
    };
  }
  if (scopes.length > 1) {
    limitations.push('Evidence spans ' + scopes.length + ' execution scopes (' + scopes.join(', ') + '); evaluation uses scope "' + selectedScope + '" and never sums across scopes.');
  }
  const { observations, conflicts } = collectObservations(inScope);
  if (conflicts.length > 0) {
    limitations.push(...conflicts);
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Conflicting observations of the same durable record were collected; the conflict must be resolved before any verdict.', countedRows: null, usedEvidence, limitations };
  }
  const distinctRecords = observations.length;
  const sawComplete = inScope.some(record => record.completeness === 'full');
  for (const record of inScope) {
    if (record.completeness === 'partial') limitations.push('Record evidence from ' + record.id + ' is partial; counts are bounds, not proofs.');
  }
  if (predicate.expectation === 'same_value_on_repeat') {
    // Value equality is established only by explicit before/after value
    // observations for the same record; row counts never establish it.
    // Comparison is canonical (sorted keys) and the temporal ordering of the
    // observations is validated when timestamps are provided.
    const valuePairs = inScope.flatMap(record => {
      const payload = record.payload as { valueBefore?: unknown; valueAfter?: unknown; observedAtBefore?: unknown; observedAtAfter?: unknown };
      if (!payload || !('valueBefore' in payload) || !('valueAfter' in payload)) return [];
      if (typeof payload.observedAtBefore === 'string' && typeof payload.observedAtAfter === 'string'
        && Date.parse(payload.observedAtAfter) < Date.parse(payload.observedAtBefore)) {
        limitations.push('Observation ' + record.id + ' declares its after-state timestamp before its before-state timestamp; temporal ordering is invalid.');
        return [];
      }
      return [{ recordId: record.id, before: payload.valueBefore, after: payload.valueAfter }];
    });
    if (valuePairs.length === 0) {
      limitations.push('No valid before/after value observations were collected; row counts cannot establish durable-state consistency.');
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable-state consistency requires value observations across the retry, not row counts.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    const canonical = (value: unknown): string => JSON.stringify(value, Object.keys((value ?? {}) as object).sort());
    const diverged = valuePairs.filter(pair => canonical(pair.before) !== canonical(pair.after));
    if (diverged.length > 0) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'Durable state diverged across the retry for ' + diverged.length + ' record(s).', countedRows: distinctRecords, usedEvidence, limitations };
    }
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'supported', reason: 'Observed values were canonically identical before and after the retry for every collected record.', countedRows: distinctRecords, usedEvidence, limitations };
  }

  if (distinctRecords === 0 && !inScope.some(record => recordRows(record) !== null)) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable records exist but contain no row readback for the effect.', countedRows: null, usedEvidence, limitations };
  }

  // ---- Predicate semantics per expectation ----
  const needsResponseOutcome = predicate.expectation === 'no_new_rows_on_repeat' && context.operation === 'idempotent_retry';
  if (needsResponseOutcome && responseEvidence.length === 0) {
    limitations.push('The original outcome being returned cannot be established without response evidence; durable rows alone prove only persistence.');
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Idempotent-retry obligations require response evidence showing the retry returned the original outcome.', countedRows: distinctRecords, usedEvidence, limitations };
  }
  if (needsResponseOutcome) {
    // Build 24D: the presence of response evidence is not sufficient — the
    // retry outcome must be equivalent to the original outcome. Attempt pairs
    // must carry matching outcome identifiers (or an explicit equivalent
    // replay); a differing outcome contradicts the obligation.
    const outcomePairsMismatch = responseEvidence.some(record => {
      const payload = record.payload as { attempts?: Array<{ attempt?: number; bookingId?: string; outcomeId?: string }> };
      const attempts = payload.attempts ?? [];
      const first = attempts.find(entry => entry.attempt === 1) ?? attempts[0];
      const retry = attempts.find(entry => entry.attempt === 2) ?? attempts[1];
      if (!first || !retry) return false;
      const firstOutcome = first.bookingId ?? first.outcomeId;
      const retryOutcome = retry.bookingId ?? retry.outcomeId;
      if (firstOutcome === undefined || retryOutcome === undefined) return false;
      return firstOutcome !== retryOutcome;
    });
    if (outcomePairsMismatch) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'The retry returned a different outcome than the original attempt; equivalence was not established.', countedRows: distinctRecords, usedEvidence, limitations };
    }
  }
  // Upper-bound style expectations (at most once / no new rows).
  if (predicate.expectation === 'count_at_most_one' || predicate.expectation === 'no_new_rows_on_repeat') {
    if (distinctRecords >= 2) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: distinctRecords + ' distinct durable records were observed for the effect — duplication contradicts the obligation.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    if (!sawComplete) {
      if (distinctRecords === 1) {
        return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'One witness in a partial read is a lower bound; it cannot establish an upper bound of one.', countedRows: distinctRecords, usedEvidence, limitations };
      }
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'No rows observed, but the read is incomplete — absence is not proof.', countedRows: 0, usedEvidence, limitations };
    }
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'supported', reason: 'A complete read observed at most one distinct durable record for the effect.', countedRows: distinctRecords, usedEvidence, limitations };
  }

  // Exactly-once: completeness is required to establish equality; exceeding
  // the bound refutes it even from an incomplete read. Applicability is
  // separated from behavioural status: a complete zero-record read with an
  // ESTABLISHED trigger contradicts the claim (the effect should have
  // happened); an unestablished trigger stays unresolved; an explicitly
  // non-applicable trigger is not_applicable.
  if (predicate.expectation === 'count_exactly_one') {
    if (distinctRecords >= 2) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: distinctRecords + ' distinct durable records were observed — the exactly-once claim is refuted even though the read was not complete.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    if (!sawComplete) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Completeness is not established; exactly-once cannot be claimed from a partial read.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    if (distinctRecords === 1) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'supported', reason: 'Exactly one durable record was observed under a complete read.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    // Complete read, zero records: separate applicability from behaviour.
    if (context.triggerEstablished === true) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'The trigger was established and a complete read observed zero records — the claimed effect did not occur.', countedRows: 0, usedEvidence, limitations };
    }
    if (context.triggerEstablished === false) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'not_applicable', reason: 'The trigger was explicitly established as not applicable; the zero-record observation is consistent with the obligation not applying.', countedRows: 0, usedEvidence, limitations };
    }
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'A complete read observed no records, but trigger applicability was not established; zero could mean the effect never applied rather than that it failed.', countedRows: 0, usedEvidence, limitations };
  }

  return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Evidence does not satisfy the predicate requirements.', countedRows: distinctRecords, usedEvidence, limitations };
}
