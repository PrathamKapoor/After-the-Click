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
import { randomUUID, createHash } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { EVALUATOR_VERSION } from './obligations.ts';
import {getInvestigationDetail} from './investigation.ts';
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

/** Evidence evaluated under superseded semantics remains available as history,
 * but cannot be shown as current verification without running the current evaluator. */
async function currentEvaluation(db: WorkspaceDb, actor:AuthenticatedRequest, projectId:string, investigationId: string, verdict: string | null): Promise<boolean> {
  if (verdict !== 'supported' && verdict !== 'contradicted') return false;
  const step = await db.selectFrom('investigation_steps')
    .where('investigation_id','=',investigationId).where('kind','=','evaluation')
    .orderBy('seq','desc').orderBy('created_at','desc').select(['detail']).executeTakeFirst();
  if (!step) return false;
  try {
    const evaluation = JSON.parse(step.detail) as {evaluatorVersion?: unknown; verdict?: unknown};
    const detail=await getInvestigationDetail(db,actor,projectId,investigationId);
    return evaluation.evaluatorVersion===EVALUATOR_VERSION&&evaluation.verdict===verdict&&detail.currentVerdict===verdict;
  } catch { return false; }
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
    const decisive = investigation.verdict === 'supported' || investigation.verdict === 'contradicted';
    if (decisive && (findings.length === 0 || findings.some(finding => finding.superseded_at !== null) ||
        !await currentEvaluation(db,actor,projectId,investigation.id,investigation.verdict))) {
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
  /** Reviewed logical effect identity of the reference side (provenance). */
  logicalEffectId?: string | null;
  /** Identity version of the reference side. */
  version?: number;
}

export interface ReleaseComparison {
  referenceDigest: string;
  candidateDigest: string;
  compatible: boolean;
  incompatibilityReason: string | null;
  /** Coverage: fraction of reference obligations with a one-to-one logical
   *  match on the candidate side. Zero rows = zero coverage, never a pass. */
  coverage: { applicable: number; matched: number; coverageRatio: number };
  /** Comparability: whether the two sides are distinct, reviewed and share a
   *  comparable execution context. Independent of the verdict. */
  comparability: { comparable: boolean; reason: string | null };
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
  /** Project-scoped reviewed logical effect identity (operation + effect kind +
   *  resource scope + normalized predicate semantics + version). Snapshot
   *  identity (effectId) is provenance only and is excluded from the pairing key. */
  logicalEffectId?: string | null;
  /** Identity version; bumps on a material rule change. Defaults to 1. */
  version?: number;
  revisionDigest: string;
  reviewState: string;
  verdict: string | null;
  /** Context from the exact executed job, null when no comparable observation exists.
   * Undefined is retained for pure legacy predicate comparisons; the project API always sets it. */
  executionContext?: string | null;
}

/** Derive the comparison context from observed runner manifest metadata, never
 * from a draft binding. Runtime paths, revision digest and correlation UUIDs
 * differ across releases by design, but scenario and observation semantics must match. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableJson((value as Record<string, unknown>)[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}

export function comparisonExecutionContext(raw: string): string | null {
  try {
    const manifest = JSON.parse(raw) as {scenario?: unknown; faultSchedule?: unknown; isolation?: unknown; steps?: unknown};
    if (typeof manifest.scenario !== 'string' || !manifest.scenario.trim() || !Array.isArray(manifest.steps) || !manifest.steps.length) return null;
    const steps = manifest.steps.map(rawStep => {
      if (!rawStep || typeof rawStep !== 'object') throw new Error('invalid step');
      const step = rawStep as {producesEvidence?: unknown};
      if (!Array.isArray(step.producesEvidence) || !step.producesEvidence.length) throw new Error('no reviewed collector scope');
      return step.producesEvidence.map(rawCollector => {
        if (!rawCollector || typeof rawCollector !== 'object') throw new Error('invalid collector');
        const collector = rawCollector as {collector?: unknown; authority?: unknown; scope?: unknown; uri?: unknown};
        if (typeof collector.collector !== 'string' || typeof collector.authority !== 'string' || typeof collector.scope !== 'string') throw new Error('invalid collector scope');
        let semanticBinding: string | null = null;
        if (collector.authority === 'primary-record' || collector.authority === 'response') {
          const config = JSON.parse(typeof collector.uri === 'string' ? collector.uri : 'null') as Record<string, unknown> | null;
          if (!config) throw new Error('collector contract missing');
          if (collector.collector === 'sqlite' && config.kind === 'sqlite-readback-v1') {
            if (typeof config.table !== 'string' || typeof config.idColumn !== 'string' || typeof config.correlationColumn !== 'string' || typeof config.operation !== 'string') throw new Error('malformed readback binding');
            semanticBinding = stableJson({kind:config.kind,table:config.table,idColumn:config.idColumn,correlationColumn:config.correlationColumn,
              operation:config.operation,collectorId:config.collectorId??null,fixedScope:config.fixedScope??null,jsonState:config.jsonState??null,fresh:config.fresh===true});
          } else if (collector.collector === 'postgres' && config.kind === 'postgres-readback-v1') {
            if (typeof config.schema !== 'string' || typeof config.table !== 'string' || typeof config.idColumn !== 'string' ||
                typeof config.correlationColumn !== 'string' || typeof config.operation !== 'string') throw new Error('malformed PostgreSQL readback binding');
            semanticBinding = stableJson({kind:config.kind,collectorId:config.collectorId??null,schema:config.schema,table:config.table,
              idColumn:config.idColumn,correlationColumn:config.correlationColumn,operation:config.operation,stateColumn:config.stateColumn??null});
          } else if (collector.collector === 'http' && config.kind === 'http-readback-v1') {
            if (typeof config.endpoint !== 'string' || typeof config.operation !== 'string' || (typeof config.correlationField === 'string') === (typeof config.correlationHeader === 'string') || typeof config.outcomeIdField !== 'string') throw new Error('malformed response binding');
            semanticBinding = stableJson({kind:config.kind,endpoint:config.endpoint,operation:config.operation,correlationField:config.correlationField??null,correlationHeader:config.correlationHeader??null,responseCorrelationField:config.responseCorrelationField??null,
              outcomeIdField:config.outcomeIdField,body:config.body??null,timeoutMs:config.timeoutMs??null,scenario:config.scenario??'sequential-retry',faultAdapter:config.faultAdapter??null});
          } else throw new Error('unknown collector contract');
        }
        // Keep actual user data and secrets out of even the internal comparison identity.
        const bindingDigest = semanticBinding === null ? null : createHash('sha256').update(semanticBinding).digest('hex');
        return [collector.collector, collector.authority, collector.scope,bindingDigest];
      }).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    });
    const schedule = typeof manifest.faultSchedule === 'string' ? manifest.faultSchedule : manifest.scenario;
    const isolationRaw=manifest.isolation as {mode?:unknown;image?:unknown;network?:unknown}|undefined;
    let isolation:Record<string,unknown>;
    if (isolationRaw===undefined || isolationRaw.mode==='trusted-local') isolation={mode:'trusted-local'};
    else if(isolationRaw.mode==='container-required'&&typeof isolationRaw.image==='string'&&/^sha256:[a-f0-9]{64}$/.test(isolationRaw.image)&&isolationRaw.network==='none') isolation={mode:'container-required',image:isolationRaw.image,network:'none'};
    else return null;
    return JSON.stringify({scenario:manifest.scenario,schedule,isolation,steps});
  } catch { return null; }
}

/** Compares reviewed obligation outcomes between two revisions (Build 33A.1).
 *  Matching requires the reviewed logical effect identity (operation + effect
 *  kind + resource scope + normalized predicate semantics + version) to be
 *  identical; snapshot-generated effectId is provenance only and is excluded
 *  from the pairing key. Obligations with duplicate candidate matches on the
 *  candidate side are ambiguous and stay unresolved (fail closed).
 *  Applicability changes are explicit; nothing is silently dropped. */
export function compareObligations(reference: ComparisonObligation[], candidate: ComparisonObligation[]): ReleaseComparison {
  const rows: ComparisonRow[] = [];
  const candidateByKey = new Map<string, ComparisonObligation[]>();
  for (const obligation of candidate) {
    const key = logicalPairingKey(obligation);
    const list = candidateByKey.get(key) ?? [];
    list.push(obligation);
    candidateByKey.set(key, list);
  }
  const referenceKeys = new Set<string>();
  for (const referenceObligation of reference) {
    const key = logicalPairingKey(referenceObligation);
    referenceKeys.add(key);
    const matches = candidateByKey.get(key) ?? [];
    if (matches.length === 0) {
      rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title, referenceState: referenceObligation.verdict ?? referenceObligation.reviewState, candidateState: null, transition: 'applicability_changed', logicalEffectId: referenceObligation.logicalEffectId, version: referenceObligation.version });
      continue;
    }
    if (matches.length > 1) {
      rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title, referenceState: referenceObligation.verdict ?? null, candidateState: null, transition: 'unresolved', ambiguity: matches.length + ' candidate obligations share the same logical effect identity; the mapping is ambiguous and stays unresolved.', logicalEffectId: referenceObligation.logicalEffectId, version: referenceObligation.version });
      continue;
    }
    const candidateObligation = matches[0];
    // A completed result is not evidence for a different fault schedule or
    // collector scope; historical runs lacking this context must be re-run.
    if ((referenceObligation.executionContext !== undefined || candidateObligation.executionContext !== undefined) &&
        (!referenceObligation.executionContext || !candidateObligation.executionContext ||
         referenceObligation.executionContext !== candidateObligation.executionContext)) {
      rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title,
        referenceState: referenceObligation.verdict ?? null, candidateState: candidateObligation.verdict ?? null,
        transition: 'unresolved', ambiguity: 'Missing or incompatible executed fault schedule or collector scope; run comparable reviewed experiments.', logicalEffectId: referenceObligation.logicalEffectId, version: referenceObligation.version });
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
    rows.push({ obligationId: referenceObligation.id, kind: referenceObligation.kind, title: referenceObligation.title, referenceState, candidateState, transition, logicalEffectId: referenceObligation.logicalEffectId, version: referenceObligation.version });
  }
  for (const candidateObligation of candidate) {
    const key = logicalPairingKey(candidateObligation);
    if (!referenceKeys.has(key)) {
      rows.push({ obligationId: candidateObligation.id, kind: candidateObligation.kind, title: candidateObligation.title, referenceState: null, candidateState: candidateObligation.verdict ?? candidateObligation.reviewState, transition: 'applicability_changed', logicalEffectId: candidateObligation.logicalEffectId, version: candidateObligation.version });
    }
  }
  const referenceCount = reference.length;
  // matched = reference obligations with exactly one candidate counterpart
  const matchedReference = reference.filter(r => {
    const key = logicalPairingKey(r);
    const matches = candidateByKey.get(key) ?? [];
    return matches.length === 1;
  }).length;
  const coverageRatio = referenceCount === 0 ? 0 : matchedReference / referenceCount;
  const summary = Object.fromEntries([
    'newly_supported', 'newly_contradicted', 'still_contradicted', 'possible_fix', 'unresolved', 'applicability_changed', 'unchanged_supported'
  ].map(key => [key, rows.filter(row => row.transition === key).length])) as Record<ComparisonTransition, number>;
  const incompatibleContext = rows.some(row => row.ambiguity?.startsWith('Missing or incompatible'));
  const comparable = referenceCount > 0 && candidate.length > 0 && !incompatibleContext;
  const incompatibilityReason: string | null = comparable ? null
    : referenceCount === 0 || candidate.length === 0
      ? 'Insufficient coverage: zero reviewed obligation pairs compared.'
      : 'Completed executions have missing or incompatible investigation context.';
  return { referenceDigest: '', candidateDigest: '', compatible: comparable,
    incompatibilityReason,
    coverage: { applicable: referenceCount, matched: matchedReference, coverageRatio },
    comparability: { comparable, reason: incompatibilityReason },
    rows, summary };
}

/** Logical pairing key: reviewed logical effect identity plus version.
 *  Two obligations that represent the same business effect across revisions
 *  (e.g. a comment-only re-import) share the same key and match one-to-one.
 *  Obligations without a reviewed logical identity (pre-012) fall back to the
 *  predicate + effect binding + operation key so legacy data keeps working. */
function logicalPairingKey(obligation: ComparisonObligation): string {
  if (obligation.logicalEffectId) {
    return [obligation.logicalEffectId, String(obligation.version ?? 1)].join('\u0000');
  }
  return [obligation.predicate, obligation.effectId ?? '', obligation.operation ?? ''].join('\u0000');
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
    const rows = await db.selectFrom('obligations').where('snapshot_id', '=', snapshotId).select(['id', 'kind', 'title', 'predicate', 'effect_id', 'operation', 'logical_effect_id', 'revision_digest', 'review_state']).execute();
    const investigationRows = await db.selectFrom('investigations_ext')
      .where('project_id', '=', projectId)
      .select(['id', 'obligation_id', 'verdict', 'status', 'created_at'])
      .execute();
    const selected = selectVerdict(investigationRows as never);
    // Resolve identity version from the reviewed_effect_identities table when
    // present; pre-012 rows default to version 1 with a lazily computable key.
    const versions = new Map<string, number>();
    if (rows.some(row => row.logical_effect_id)) {
      const identityRows = await db.selectFrom('reviewed_effect_identities')
        .where('snapshot_id', '=', snapshotId)
        .select(['logical_effect_id', 'version'])
        .execute();
      for (const row of identityRows) versions.set(row.logical_effect_id, row.version);
    }
    return Promise.all(rows.map(async row => {
      const chosen = selected.get(row.id);
      let executionContext: string | null = null;
      let verdict = chosen?.verdict ?? null;
      if (chosen) {
        const findings = await db.selectFrom('findings').where('investigation_id','=',chosen.investigationId)
          .select(['superseded_at']).execute();
        // Any invalidated supporting finding conservatively invalidates active comparison.
        if (findings.length === 0 || findings.some(finding => finding.superseded_at !== null) || !await currentEvaluation(db,actor,projectId,chosen.investigationId,verdict)) verdict = null;
        else {
          const jobs = await db.selectFrom('investigation_steps')
            .innerJoin('execution_jobs','execution_jobs.id','investigation_steps.job_id')
            .where('investigation_steps.investigation_id','=',chosen.investigationId)
            .where('execution_jobs.project_id','=',projectId)
            .where('execution_jobs.status','=','complete')
            .select(['execution_jobs.manifest','execution_jobs.id']).distinct().execute();
          const contexts = jobs.map(job => comparisonExecutionContext(job.manifest));
          if (contexts.length > 0 && contexts.every(value => value !== null && value === contexts[0])) executionContext = contexts[0];
        }
      }
      return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      predicate: row.predicate,
      effectId: row.effect_id,
      operation: row.operation,
      logicalEffectId: row.logical_effect_id ?? null,
      version: row.logical_effect_id ? (versions.get(row.logical_effect_id) ?? 1) : 1,
      revisionDigest: row.revision_digest,
      reviewState: row.review_state,
      verdict,
      executionContext
      };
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
  // Comparability: distinct revisions, both sides reviewed, comparable execution context (ATC66-02).
  const comparable = !selfCheck && reviewed && comparison.comparability.comparable;
  // Coverage: full one-to-one logical match required for a verdict; zero
  // coverage never passes (two empty revisions are not compatible).
  const fullCoverage = comparison.coverage.coverageRatio === 1;
  const compatible = comparable && reviewed && fullCoverage;
  let incompatibilityReason: string | null;
  if (selfCheck) {
    incompatibilityReason = 'Self-check: both sides reference the same revision. A release comparison requires a distinct candidate revision.';
  } else if (!reviewed) {
    incompatibilityReason = 'Unreviewed obligations participate: approve the obligations on both revisions before treating the comparison as a verified release comparison.';
  } else if (!fullCoverage) {
    incompatibilityReason = comparison.coverage.matched === 0 && comparison.coverage.applicable === 0
      ? 'Insufficient coverage: zero reviewed obligation pairs compared.'
      : 'Insufficient coverage: not every reviewed obligation has a one-to-one counterpart on the other revision.';
  } else if (!comparison.comparability.comparable) {
    incompatibilityReason = comparison.comparability.reason ?? 'Completed executions have missing or incompatible investigation context.';
  } else {
    incompatibilityReason = null;
  }
  const result: ReleaseComparison = {
    ...comparison,
    referenceDigest: reference.digest,
    candidateDigest: candidate.digest,
    compatible,
    incompatibilityReason,
    coverage: comparison.coverage,
    comparability: comparison.comparability,
    rows: comparison.rows,
    summary: comparison.summary
  };
  const workspaceId = await projectWorkspaceId(db, projectId);
  await appendAudit(db, workspaceId, actor.user.id, 'comparison.created', randomUUID(), JSON.stringify({ projectId, referenceSnapshotId, candidateSnapshotId, compatible }));
  return result;
}

async function projectWorkspaceId(db: WorkspaceDb, projectId: string): Promise<string> {
  const row = await db.selectFrom('projects').where('id', '=', projectId).select(['workspace_id']).executeTakeFirst();
  if (!row) throw new WorkspaceError('not-found', 'Project not found', 404);
  return row.workspace_id;
}
