// Campaign · typed obligations and deterministic evaluation (atc-eval-7).
//
// Obligations are typed correctness candidates derived from discovery.
// Evaluation is a separately identified evaluator version with strict
// three/four-valued semantics: missing evidence is never proof of absence,
// telemetry never proves durable persistence, and contradictory evidence
// stays unresolved rather than picking a side.
import { randomUUID, createHash } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, appendAudit, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';

export const EVALUATOR_VERSION = 'atc-eval-7';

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

/** Canonical, whitespace-insensitive predicate semantics used for logical
 *  effect identity. Two obligations that differ only by comments, formatting
 *  or whitespace in the source produce the same normalized predicate key. */
function normalizedPredicateKey(predicateRaw: string): string | null {
  let parsed: ObligationPredicate | null = null;
  try { parsed = JSON.parse(predicateRaw) as ObligationPredicate; } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.expectation !== 'string' || typeof parsed.effect !== 'string') return null;
  const norm = {
    expectation: parsed.expectation,
    effect: parsed.effect,
    correlationKey: typeof parsed.correlationKey === 'string' ? parsed.correlationKey : null
  };
  return canonical(norm);
}

/** Stable, versioned, project-scoped logical effect identity.
 *  Bound to operation + effect kind + resource scope + normalized predicate
 *  semantics + version. Independent of snapshot identity (effect_id /
 *  candidate_id) which change on every import and are retained as provenance
 *  only. Returns null when the inputs cannot be deterministically normalized. */
export function computeLogicalEffectId(kind: ObligationKind, operation: string | null, predicateRaw: string, version: number): string | null {
  const op = typeof operation === 'string' && operation.trim() ? operation.trim() : null;
  if (!op) return null;
  const predicateKey = normalizedPredicateKey(predicateRaw);
  if (predicateKey === null) return null;
  const resourceScope = op.toLowerCase();
  const input = `${kind}\u0000${op}\u0000${resourceScope}\u0000${predicateKey}\u0000${version}`;
  return 'lei-' + createHash('sha256').update(input).digest('hex').slice(0, 32);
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
      const logicalEffectId = computeLogicalEffectId(draft.kind, candidate.path ?? null, predicate, 1);
      const predicateKey = logicalEffectId ? normalizedPredicateKey(predicate) : null;
      // Reuse an existing reviewed identity for the same logical effect and
      // version (e.g. a comment-only re-import) instead of inserting a duplicate
      // row that would violate (project_id, logical_effect_id, version) uniqueness.
      // The logical effect identity is stable across revisions by design.
      let identityId: string | null = null;
      let identityReused = false;
      if (logicalEffectId && predicateKey !== null) {
        const existing = await db.selectFrom('reviewed_effect_identities')
          .where('project_id', '=', projectId)
          .where('logical_effect_id', '=', logicalEffectId)
          .where('version', '=', 1)
          .select(['id'])
          .executeTakeFirst();
        if (existing) {
          identityId = existing.id;
          identityReused = true;
        } else {
          identityId = 'lei-' + randomUUID();
        }
      }
      await db.insertInto('obligations').values({
        id, project_id: projectId, snapshot_id: snapshotId, kind: draft.kind,
        predicate, title: fill(template.title, values), description: fill(template.description, values),
        entity: draft.entity ?? null, operation: candidate.path ?? null,
        required_evidence: fill(template.requiredEvidence, values), limitations: template.limitations,
        review_state: 'discovered', reviewed_by: null, reviewed_at: null,
        revision_digest: snapshot.digest, candidate_id: draft.candidateId ?? null,
        effect_id: draft.candidateId ?? null,
        logical_effect_id: logicalEffectId ?? null,
        created_at: now, updated_at: now
      }).execute();
      if (identityId && logicalEffectId && predicateKey !== null && !identityReused) {
        await db.insertInto('reviewed_effect_identities').values({
          id: identityId, project_id: projectId, snapshot_id: snapshotId, version: 1,
          logical_effect_id: logicalEffectId, operation: candidate.path ?? 'unspecified',
          effect_kind: draft.kind, resource_scope: (candidate.path ?? 'unspecified').toLowerCase(),
          predicate_canonical: predicateKey, predicate_hash: createHash('sha256').update(predicateKey).digest('hex').slice(0, 16),
          review_state: 'reviewed', reviewed_by: null, reviewed_at: null,
          supersedes_version_id: null, source_candidate_id: draft.candidateId ?? null,
          effect_id: draft.candidateId ?? null, created_at: now, updated_at: now
        }).execute();
      }
      created.push({ id, kind: draft.kind, title: fill(template.title, values) });
    }
  }
  await appendAudit(db, project.workspaceId, actor.user.id, 'obligations.proposed', snapshotId, JSON.stringify({ projectId, count: created.length }));
  return { created: created.length, obligations: created };
}

// A scalar query for use inside reads and conditional writes. Ambiguous latest
// timestamps (distinct revisions at the same instant) are not current proof.
export function currentSourceDigestQuery(db: WorkspaceDb, projectId: string, field: 'digest'|'id' = 'digest') {
  const sources = db.selectFrom('source_snapshots').where('project_id', '=', projectId);
  const latestTime = sources.select('created_at').orderBy('created_at', 'desc').limit(1);
  return sources.where('created_at', '=', latestTime)
    .select(eb => eb.fn.min<string>(field).as('digest'))
    .having(eb => eb(eb.fn.count(field).distinct(), '=', 1));
}

export async function listObligations(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown>[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const rows = await db.selectFrom('obligations')
    .where('project_id', '=', projectId)
    .orderBy('created_at', 'desc')
    .select(['id', 'kind', 'title', 'description', 'predicate', 'entity', 'operation', 'required_evidence', 'limitations', 'review_state', 'revision_digest', 'candidate_id', 'logical_effect_id', 'created_at','snapshot_id'])
    .select(currentSourceDigestQuery(db,projectId,'id').as('current_snapshot_id'))
    .select(currentSourceDigestQuery(db, projectId).as('current_revision_digest'))
    .limit(200).execute();
  return rows.map(row => ({...row, recorded_review_state:row.review_state,
    review_state:row.snapshot_id===row.current_snapshot_id&&row.revision_digest===row.current_revision_digest?row.review_state:'stale'}));
}

export async function reviewObligation(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, obligationId: string, decision: 'approved' | 'superseded'): Promise<Record<string, unknown>> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not review obligations', 403);
  if (decision !== 'approved' && decision !== 'superseded') throw new WorkspaceError('invalid-input','Explicit obligation review decision required',400);
  const original = await db.selectFrom('obligations').where('id','=',obligationId).where('project_id','=',projectId).select('id').executeTakeFirst();
  if(!original)throw new WorkspaceError('not-found','Obligation not found',404);
  const now = new Date().toISOString();
  const update = await db.updateTable('obligations').set({ review_state: decision, reviewed_by: actor.user.id, reviewed_at: now, updated_at: now })
    .where('id', '=', obligationId).where('project_id', '=', projectId)
    .where('snapshot_id','=',currentSourceDigestQuery(db,projectId,'id')).where('revision_digest','=',currentSourceDigestQuery(db,projectId)).executeTakeFirst();
  if(Number(update.numUpdatedRows)!==1)throw new WorkspaceError('stale-obligation','Review an obligation from the current source; the old decision is retained only for its recorded revision.',409);
  await appendAudit(db, project.workspaceId, actor.user.id, 'obligation.' + decision, obligationId, JSON.stringify({ projectId }));
  const updated = await db.selectFrom('obligations').where('id', '=', obligationId).where('project_id','=',projectId).selectAll().executeTakeFirstOrThrow();
  return updated as unknown as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// atc-eval-7 · deterministic evaluation of evidence against a predicate.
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
  sourceRevisionDigest?: string | undefined;
  runId?: string | undefined;
  rawPayload?: string | undefined;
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
  if (!parsed || typeof parsed !== 'object' || typeof parsed.effect !== 'string' || typeof parsed.expectation !== 'string') {
    throw new WorkspaceError('invalid-input', 'Obligation predicate is missing effect or expectation', 400);
  }
  const knownExpectations = ['count_exactly_one', 'count_at_most_one', 'no_new_rows_on_repeat', 'same_value_on_repeat'];
  if (!knownExpectations.includes(parsed.expectation)) {
    throw new WorkspaceError('invalid-input', 'Unknown predicate expectation: ' + String(parsed.expectation), 400);
  }
  return parsed;
}

/** Canonical JSON without dropping nested keys. Arrays retain their order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : item);
}

function recordRows(record: EvidenceRecordView): RowWitness | null {
  const payload = record.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const container = payload as { rows?: unknown[]; readback?: { rows?: unknown[] }; result?: { rows?: unknown[] } };
  const rows = container.rows ?? container.readback?.rows ?? container.result?.rows;
  if (!Array.isArray(rows) || Array.from(rows).some(row => row === null || typeof row !== 'object' || Array.isArray(row))) return null;
  return {
    correlationKey: typeof payload.correlationKey === 'string' ? payload.correlationKey : undefined,
    operation: typeof payload.operation === 'string' ? payload.operation : undefined,
    table: typeof payload.table === 'string' ? payload.table : undefined,
    rows: rows as Record<string, unknown>[]
  };
}

function rowIdentity(row: Record<string, unknown>): string | null {
  const id = row.id;
  if (typeof id === 'string' && id.trim() && id.trim() === id) return id;
  if (typeof id === 'number' && Number.isSafeInteger(id)) return String(id);
  return null;
}

/** Full observations assert a complete set, not merely a lower bound. A
 * malformed row, contradictory complete set, or contradictory identity is
 * unresolved rather than silently omitted. */
function collectObservations(records: EvidenceRecordView[], mappedCollectors: boolean) {
  const rowsByIdentity = new Map<string, string>();
  const fullSets: Set<string>[] = [];
  const tables = new Set<string>();
  const tablesByCollector=new Map<string,string>();
  const conflicts: string[] = [];
  const excluded: string[]=[];
  for (const record of records) {
    const witness = recordRows(record);
    const rows=witness?.rows??[];
    const identities=new Set<string>();
    const valid=!!witness&&rows.every(row=>{
      const identity=rowIdentity(row);
      if(identity===null||identities.has(identity))return false;
      identities.add(identity);return true;
    });
    if(!valid){
      if(record.completeness==='full')conflicts.push('Missing, malformed or duplicate durable readback: '+record.id);
      else excluded.push(record.id);
      continue;
    }
    if (witness?.table) {
      tables.add(witness.table);
      const collector=record.payload.collectorId;
      if(mappedCollectors&&typeof collector==='string'){
        if(tablesByCollector.has(collector)&&tablesByCollector.get(collector)!==witness.table) conflicts.push('Collector changed its declared physical table: '+collector);
        tablesByCollector.set(collector,witness.table);
      }
    }
    for(const row of rows){
      const identity=rowIdentity(row)!;
      const content=canonical(row);
      if(rowsByIdentity.has(identity)&&rowsByIdentity.get(identity)!==content)conflicts.push('Conflicting content for durable record '+identity);
      rowsByIdentity.set(identity,content);
    }
    if(record.completeness==='full')fullSets.push(identities);
  }
  if(tables.size>1&&!mappedCollectors)conflicts.push('Conflicting durable record tables within the same effect binding.');
  for(const full of fullSets){
    if(full.size!==rowsByIdentity.size||[...rowsByIdentity.keys()].some(id=>!full.has(id)))conflicts.push('Conflicting complete read: complete identity set disagrees with other observations.');
  }
  return {distinctRecords:rowsByIdentity.size,sawComplete:fullSets.length>0,conflicts,excluded};
}

export interface Evaluation {
  evaluatorVersion: string;
  verdict: Verdict;
  reason: string;
  countedRows: number | null;
  usedEvidence: string[];
  limitations: string[];
}

/** Evaluate evidence only in an established effect, execution and requested
 * operation/correlation context. Authority is supplied by the trusted caller;
 * this function checks the semantics of its observations, not their origin. */
/** Reviewed, versioned relationship between a successful response field and
 * the independently collected durable reference. Distinguishes a public
 * confirmation code (response namespace) from a private primary key
 * (durable namespace). A deterministic mapping of 'none' requires exact
 * value equality across namespaces; no guessed or lossy coercion is allowed. */
export interface ResponseDurableIdentityMapping {
  responseField: string;
  durableField: string;
  responseNamespace: string;
  durableNamespace: string;
  deterministicMapping: 'none';
  observationWindowMs?: number;
}

export function evaluateObligation(predicateRaw: string, evidence: EvidenceRecordView[], context: { correlationKey?: string; operation?: string; obligationKind?: ObligationKind; correlationScope?: string; effectId?: string | undefined; triggerEstablished?: boolean | undefined; triggerEvidenceIds?: string[] | undefined; expectedRevisionDigest?: string | undefined; actualRevisionDigest?: string | undefined; identityMapping?: ResponseDurableIdentityMapping; /** Expected attempt count derived from the approved immutable schedule (default 2: one original + one retry). Attempt identity is the attempt number, independent of arrival, completion and array position. */ expectedAttempts?: number }): Evaluation {
  const predicate = parsePredicate(predicateRaw);
  const limitations: string[] = [];
  const usedEvidence: string[] = [];

  // ---- Revision validation ----
  if ((context.expectedRevisionDigest || context.actualRevisionDigest) && (!context.expectedRevisionDigest || !context.actualRevisionDigest || context.expectedRevisionDigest !== context.actualRevisionDigest)) {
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

  // Scope first, for every authority, before allowing evidence to affect a verdict.
  const scopes = [...new Set(bound.filter(record => record.authority === 'primary-record').map(record => record.scope))];
  const selectedScope = context.correlationScope ?? (scopes.length === 1 ? scopes[0] : undefined);
  if (!selectedScope || !scopes.includes(selectedScope)) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable readback execution scope is missing or ambiguous; evidence cannot be borrowed from another execution.', countedRows: null, usedEvidence, limitations };
  }
  const attributed = bound.filter(record => {
    if (record.scope !== selectedScope) {
      limitations.push('Excluded evidence from another execution scope: ' + record.id); return false;
    }
    const payload = record.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      limitations.push('Excluded malformed payload: ' + record.id); return false;
    }
    if (context.expectedRevisionDigest && (record.sourceRevisionDigest !== context.expectedRevisionDigest || record.runId !== selectedScope || createHash('sha256').update(record.rawPayload ?? JSON.stringify(payload)).digest('hex') !== record.payloadDigest || (record.rawPayload !== undefined && record.rawPayload !== JSON.stringify(payload)))) {
      limitations.push('Excluded evidence with missing, mismatched or changed source/run provenance: ' + record.id); return false;
    }
    if (context.correlationKey !== undefined && payload.correlationKey !== context.correlationKey) {
      limitations.push('Excluded missing or mismatched correlation key: ' + record.id); return false;
    }
    // For compatibility, operation=idempotent_retry is a legacy direct-call
    // retry-kind selector, not a target operation identity.
    if (context.operation && context.operation !== 'idempotent_retry' && payload.operation !== context.operation) {
      limitations.push('Excluded missing or mismatched operation: ' + record.id); return false;
    }
    return true;
  });
  const inScope = attributed.filter(record => record.authority === 'primary-record');
  const responseEvidence = attributed.filter(record => record.authority === 'response');
  usedEvidence.push(...inScope.map(record => record.id));
  if (!inScope.length) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable readback evidence bound to this effect and execution is required; observed responses alone are insufficient.', countedRows: null, usedEvidence, limitations };
  }
  const rowReads = predicate.expectation === 'same_value_on_repeat'
    ? inScope.filter(record => 'rows' in record.payload || 'readback' in record.payload || 'result' in record.payload)
    : inScope;
  const mappedCollectors=Boolean(context.effectId&&context.correlationScope&&context.correlationKey&&context.operation&&context.operation!=='idempotent_retry')&&
    rowReads.every(record=>typeof record.payload.collectorId==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(record.payload.collectorId)&&record.payload.correlationKey===context.correlationKey&&record.payload.operation===context.operation);
  const {distinctRecords,sawComplete,conflicts,excluded}=collectObservations(rowReads,mappedCollectors);
  for(const id of excluded){
    limitations.push('Excluded invalid incomplete observation: '+id);
    if(predicate.expectation!=='same_value_on_repeat'){const i=usedEvidence.indexOf(id);if(i>=0)usedEvidence.splice(i,1);}
  }
  if (conflicts.length > 0) {
    limitations.push(...conflicts);
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Malformed or conflicting durable readback; the conflict must be resolved before any verdict.', countedRows: null, usedEvidence, limitations };
  }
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
      const hasTime = 'observedAtBefore' in payload || 'observedAtAfter' in payload;
      if (hasTime && (typeof payload.observedAtBefore !== 'string' || typeof payload.observedAtAfter !== 'string' || !Number.isFinite(Date.parse(payload.observedAtBefore)) || !Number.isFinite(Date.parse(payload.observedAtAfter)) || Date.parse(payload.observedAtAfter) < Date.parse(payload.observedAtBefore))) {
        limitations.push('Observation ' + record.id + ' declares its after-state timestamp before its before-state timestamp; temporal ordering is invalid.');
        return [];
      }
      return [{ recordId: record.id, before: payload.valueBefore, after: payload.valueAfter }];
    });
    if (valuePairs.length === 0) {
      limitations.push('No valid before/after value observations were collected; row counts cannot establish durable-state consistency.');
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable-state consistency requires value observations across the retry, not row counts.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    const diverged = valuePairs.filter(pair => canonical(pair.before) !== canonical(pair.after));
    if (diverged.length > 0) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'Durable state diverged across the retry for ' + diverged.length + ' record(s).', countedRows: distinctRecords, usedEvidence, limitations };
    }
    if (valuePairs.length !== inScope.length || !inScope.every(record => record.completeness === 'full')) return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Complete, valid before/after observations are required for support.', countedRows: distinctRecords, usedEvidence, limitations };
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'supported', reason: 'Observed values were canonically identical before and after the retry for every collected record.', countedRows: distinctRecords, usedEvidence, limitations };
  }

  if (distinctRecords === 0 && !inScope.some(record => recordRows(record) !== null)) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Durable records exist but contain no row readback for the effect.', countedRows: null, usedEvidence, limitations };
  }

  // ---- Predicate semantics per expectation ----
  // A retry promise must have a scoped, explicitly identified original and
  // retry response. Presence of response evidence is not proof of equivalence.
  // A count violation can still refute the durable side independently.
  const needsResponseOutcome = predicate.expectation === 'no_new_rows_on_repeat';
  if (needsResponseOutcome && distinctRecords < 2) {
    usedEvidence.push(...responseEvidence.map(record=>record.id));
    // The expected attempt set is derived from the approved immutable
    // schedule, not hard-coded to attempts 1 and 2. Default reviewed schedule
    // is one original plus one retry (two attempts).
    const configuredAttempts = context.expectedAttempts;
    const expectedAttempts: number = (typeof configuredAttempts === 'number' && Number.isInteger(configuredAttempts) && configuredAttempts >= 1) ? configuredAttempts : 2;
    // Attempt identity is the attempt number: independent of arrival order,
    // completion order and array position. Repeated observations of the same
    // attempt number are not separate attempts.
    const attemptsByNumber = new Map<number, Set<string>>();
    let malformed = false;
    for (const record of responseEvidence) {
      const attempts = record.payload.attempts;
      if (!Array.isArray(attempts)) { malformed = true; continue; }
      for (const entry of attempts) {
        if (!entry || typeof entry !== 'object' || !Number.isInteger(entry.attempt) || entry.attempt < 1) { malformed = true; continue; }
        if (context.expectedRevisionDigest && (entry.operation !== context.operation || entry.correlationKey !== context.correlationKey || !Number.isInteger(entry.status) || entry.status < 200 || entry.status >= 300)) { malformed = true; continue; }
        const values = [entry.outcomeId, entry.bookingId, entry.ticketId].filter(value => value !== undefined);
        if (!values.length || values.some(value => typeof value !== 'string' || !value.trim()) || new Set(values).size !== 1) { malformed = true; continue; }
        const attemptOutcomes = attemptsByNumber.get(entry.attempt) ?? new Set<string>();
        attemptOutcomes.add(values[0]);
        attemptsByNumber.set(entry.attempt, attemptOutcomes);
      }
    }
    // Every required attempt in the schedule must have an attributable
    // observation. A planned lost response is distinct from missing evidence:
    // an absent required attempt is unresolved, never a pass.
    const missingAttempts: number[] = [];
    for (let attempt = 1; attempt <= expectedAttempts; attempt++) {
      if (!attemptsByNumber.has(attempt)) missingAttempts.push(attempt);
    }
    if (malformed || missingAttempts.length > 0) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: (malformed ? 'Malformed attempt observations. ' : '') + 'Retry equivalence requires one outcome for every attempt in the reviewed schedule (' + expectedAttempts + ' expected; ' + [...attemptsByNumber.keys()].sort((a,b)=>a-b).join(',') + ' observed).', countedRows: distinctRecords, usedEvidence, limitations };
    }
    // Each attempt number must resolve to exactly one outcome value.
    for (const [attempt, outcomes] of attemptsByNumber) {
      if (outcomes.size !== 1) {
        return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'Attempt ' + attempt + ' returned ' + outcomes.size + ' distinct outcomes; repeated observations of one attempt are not separate attempts.', countedRows: distinctRecords, usedEvidence, limitations };
      }
    }
    // All attempts must agree on a single original outcome.
    const attemptValues = [...attemptsByNumber.values()].map(set => [...set][0]);
    const distinctOutcomeValues = new Set(attemptValues);
    if (distinctOutcomeValues.size > 1) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'Attempts returned conflicting outcomes (' + attemptValues.join(', ') + '); the retry did not reproduce the original outcome.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    const originalOutcome = attemptValues[0];
    // F01: the reviewed response→durable identity mapping. A public
    // confirmation code must resolve to a durable private primary key under
    // the reviewed mapping before response agreement can count as durable
    // acknowledgement. Rejects guessed mappings, lossy coercion and
    // unrelated coincidental ID matches.
    if (context.identityMapping) {
      const { responseField, durableField } = context.identityMapping;
      const durableIdentities = new Set<string>();
      for (const record of inScope) {
        const payload = record.payload;
        if (payload && typeof payload === 'object' && !Array.isArray(payload) && Array.isArray(payload.rows)) {
          for (const row of payload.rows) {
            if (row && typeof row === 'object' && !Array.isArray(row) && typeof row[durableField] === 'string' && String(row[durableField]).trim()) {
              durableIdentities.add(String(row[durableField]));
            }
          }
        }
      }
      if (!durableIdentities.has(originalOutcome)) {
        return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'The acknowledged confirmation "' + String(originalOutcome) + '" does not match any durable record under the reviewed response→durable identity mapping (response field ' + responseField + ', durable field ' + durableField + '; response namespace ' + context.identityMapping.responseNamespace + ', durable namespace ' + context.identityMapping.durableNamespace + ').', countedRows: distinctRecords, usedEvidence, limitations };
      }
    }
    // Response equivalence plus durable presence: fall through to the
    // upper-bound check, which supports only under a complete read.
  }
  if (needsResponseOutcome && context.expectedRevisionDigest && distinctRecords === 0) {
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Matching responses alone cannot identify an original durable outcome.', countedRows: 0, usedEvidence, limitations };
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
      if (context.obligationKind === 'exactly_once') return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'One persisted record does not establish exactly-once terminal delivery; no independent delivery collector is available.', countedRows: 1, usedEvidence, limitations };
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'supported', reason: 'Exactly one durable record was observed under a complete read.', countedRows: distinctRecords, usedEvidence, limitations };
    }
    // Complete read, zero records: separate applicability from behaviour.
    if (context.triggerEstablished === true) {
      const triggerIds = responseEvidence.filter(record => context.triggerEvidenceIds?.includes(record.id)).map(record=>record.id);
      if (context.expectedRevisionDigest && !triggerIds.length) return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'The claimed trigger has no attributed current evidence.', countedRows: 0, usedEvidence, limitations };
      usedEvidence.push(...triggerIds);
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'contradicted', reason: 'The trigger was established and a complete read observed zero records — the claimed effect did not occur.', countedRows: 0, usedEvidence, limitations };
    }
    if (context.triggerEstablished === false) {
      return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'not_applicable', reason: 'The trigger was explicitly established as not applicable; the zero-record observation is consistent with the obligation not applying.', countedRows: 0, usedEvidence, limitations };
    }
    return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'A complete read observed no records, but trigger applicability was not established; zero could mean the effect never applied rather than that it failed.', countedRows: 0, usedEvidence, limitations };
  }

  return { evaluatorVersion: EVALUATOR_VERSION, verdict: 'unresolved', reason: 'Evidence does not satisfy the predicate requirements.', countedRows: distinctRecords, usedEvidence, limitations };
}
