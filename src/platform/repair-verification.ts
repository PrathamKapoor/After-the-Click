import { createHash } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';
import { currentSourceDigestQuery, EVALUATOR_VERSION } from './obligations.ts';
import { approvedHttp, approvedReadbacks } from './collector-binding.ts';
import { comparisonExecutionContext } from './registry.ts';
import { advanceInvestigation, buildRepetitionExperiment, getInvestigationDetail, planInvestigation } from './investigation.ts';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const blocked = (message: string) => new WorkspaceError('repair-unavailable', message, 409);
type Anchor = { context: string; manifestDigest: string; observationIds: string[]; recordedAt: string };

async function reviewedRule(db: WorkspaceDb, project: string, id: string) {
  const obligation = await db.selectFrom('obligations').where('project_id', '=', project)
    .where('id', '=', id).selectAll().executeTakeFirst();
  if (!obligation || obligation.review_state !== 'approved' || !obligation.logical_effect_id || !obligation.operation)
    throw blocked('A currently approved rule with a reviewed effect identity is required.');
  const identity = await db.selectFrom('reviewed_effect_identities').where('project_id', '=', project)
    .where('logical_effect_id', '=', obligation.logical_effect_id)
    .select(['version', 'predicate_hash']).orderBy('version', 'desc').executeTakeFirst();
  if (!identity) throw blocked('The reviewed rule version is unavailable.');
  return {
    obligation, operation: obligation.operation,
    policy: digest(JSON.stringify([obligation.logical_effect_id, identity.version, identity.predicate_hash,
      obligation.kind, obligation.predicate, obligation.operation]))
  };
}

async function anchor(db: WorkspaceDb, project: string, run: string): Promise<Anchor | null> {
  const finding = await db.selectFrom('findings').where('project_id', '=', project)
    .where('investigation_id', '=', run).where('superseded_at', 'is', null)
    .select(['evidence_refs','created_at']).executeTakeFirst();
  if (!finding) return null;
  const ref = JSON.parse(finding.evidence_refs) as {jobId?: string; manifestDigest?: string; evaluation?: {usedEvidence?: string[]} };
  if (!ref.jobId || !ref.manifestDigest || !ref.evaluation?.usedEvidence?.length) return null;
  const job = await db.selectFrom('execution_jobs').where('project_id', '=', project)
    .where('id', '=', ref.jobId).where('status', '=', 'complete')
    .select(['manifest', 'manifest_digest']).executeTakeFirst();
  if (!job || job.manifest_digest !== ref.manifestDigest || digest(job.manifest) !== ref.manifestDigest) return null;
  const context = comparisonExecutionContext(job.manifest);
  if (!context) return null;
  return { context, manifestDigest: ref.manifestDigest,
    observationIds: [...new Set(ref.evaluation.usedEvidence)].sort(), recordedAt: finding.created_at };
}

async function baseline(db: WorkspaceDb, actor: AuthenticatedRequest, project: string, run: string) {
  const detail = await getInvestigationDetail(db, actor, project, run);
  if (detail.status !== 'complete' || detail.currentVerdict !== 'contradicted' || detail.verdictStatus !== 'current-recorded')
    throw blocked('The original run must have a current contradiction backed by intact observations.');
  const rule = await reviewedRule(db, project, String(detail.obligation_id));
  const proof = await anchor(db, project, run);
  if (!proof) throw blocked('The original scenario and evidence scope could not be resolved.');
  return { rule, proof, budget: Number(detail.budget_cents) };
}

async function candidate(db: WorkspaceDb, project: string, original: Awaited<ReturnType<typeof baseline>>) {
  const snapshot = await db.selectFrom('source_snapshots').where('project_id', '=', project)
    .where('id','=', currentSourceDigestQuery(db,project,'id')).select(['id','digest']).executeTakeFirst();
  if (!snapshot || snapshot.digest === original.rule.obligation.revision_digest)
    throw blocked('Import a distinct candidate revision into this project first.');
  const candidates = await db.selectFrom('obligations').where('snapshot_id', '=', snapshot.id)
    .where('project_id','=',project).where('logical_effect_id', '=', original.rule.obligation.logical_effect_id)
    .where('review_state', '=', 'approved').select('id').execute();
  if (candidates.length !== 1)
    throw blocked('The current candidate needs exactly one approved match for the original rule. Policy changes require a separate investigation.');
  const rule = await reviewedRule(db,project,candidates[0].id);
  if (rule.policy !== original.rule.policy) throw blocked('The candidate rule or predicate has changed.');
  const binding = await db.selectFrom('execution_bindings').where('project_id','=',project)
    .where('revision_digest','=',snapshot.digest).where('consent','=',1).where('status','=','approved')
    .orderBy('updated_at','desc').selectAll().executeTakeFirst();
  if (!binding?.approved_by || !binding.approved_at) throw blocked('Approve the candidate execution binding before verifying a repair.');
  const readbacks = approvedReadbacks(binding.collector_config, 'repair-preflight', rule.operation);
  const http = approvedHttp(binding.collector_config,binding.authorized_endpoints,'repair-preflight',rule.operation);
  if (!http || !readbacks.length || readbacks.some(readback=>readback.kind!=='sqlite-readback-v1'||!readback.fresh))
    throw blocked('Repair verification requires direct HTTP execution with fresh independent SQLite readback.');
  const runner = await db.selectFrom('runner_registrations').where('project_id','=',project)
    .where('status','=','active').where('expires_at','>',new Date().toISOString()).select('id').executeTakeFirst();
  if (!runner) throw blocked('Register an authorized runner for this project first.');
  const preview = buildRepetitionExperiment(snapshot.digest, {argv:[]}, 'repair-preflight', undefined,
    rule.obligation.effect_id??undefined, readbacks, binding.runtime_budget_ms, http);
  const context = comparisonExecutionContext(JSON.stringify(preview.manifest));
  if (!context || context !== original.proof.context)
    throw blocked('The candidate scenario, fault schedule, collector scope or isolation differs from the original run.');
  return {snapshot, rule, bindingDigest:digest(JSON.stringify([binding.id,binding.approved_at,binding.approved_manifest_digest,binding.startup_manifest,binding.authorized_endpoints,binding.collector_config,binding.runner_selection,binding.readiness_check,binding.runtime_budget_ms])), scenario:http.scenario??'sequential-retry'};
}

export async function repairPreflight(db: WorkspaceDb, actor: AuthenticatedRequest, project: string, run: string) {
  const original = await baseline(db,actor,project,run);
  const target = await candidate(db,project,original);
  return {snapshot:target.snapshot, scenario:target.scenario,
    binding:preflightBinding(run, original, target)};
}
function preflightBinding(run: string, original: Awaited<ReturnType<typeof baseline>>, target: Awaited<ReturnType<typeof candidate>>) {
  return digest(JSON.stringify([run, original.proof.manifestDigest, original.proof.observationIds,
    target.snapshot.id, target.rule.policy, target.bindingDigest]));
}
function lookup(db: WorkspaceDb, project: string, run: string, snapshot: string) {
  return db.selectFrom('repair_verifications').where('project_id','=',project)
    .where('baseline_run_id','=',run).where('candidate_snapshot_id','=',snapshot).selectAll().executeTakeFirst();
}
type Stored = NonNullable<Awaited<ReturnType<typeof lookup>>>;

export async function startRepair(db: WorkspaceDb, actor: AuthenticatedRequest, project: string, run: string, snapshot: string, token: string) {
  const membership = await requireProjectMembership(db,actor.user.id,project);
  if (membership.role === 'viewer') throw new WorkspaceError('forbidden','Viewers may not start repair verification.',403);
  const saved = await lookup(db,project,run,snapshot);
  if (saved) {
    if (saved.preflight_binding !== token) throw blocked('The submitted preflight does not match the saved verification.');
    return summarize(db,actor,saved);
  }
  try {
    const stored = await db.transaction().execute(async tx => {
      const original = await baseline(tx,actor,project,run);
      const target = await candidate(tx,project,original);
      if (snapshot !== target.snapshot.id || token !== preflightBinding(run,original,target))
        throw blocked('The candidate or evidence changed. Run preflight again.');
      const planned = await planInvestigation(tx,actor,project,target.rule.obligation.id,original.budget);
      const row: Stored = {
        project_id:project, baseline_run_id:run, candidate_snapshot_id:snapshot,
        candidate_run_id:planned.id, baseline_revision:original.rule.obligation.revision_digest,
        candidate_revision:target.snapshot.digest, policy_digest:target.rule.policy,
        context_digest:digest(original.proof.context), preflight_binding:token, scenario:target.scenario,
        baseline_anchor:JSON.stringify(original.proof), result:null
      };
      await tx.insertInto('repair_verifications').values(row).execute();
      return row;
    });
    return advanceRepair(db,actor,project,run,stored.candidate_snapshot_id);
  } catch (error) {
    const concurrent = await lookup(db,project,run,snapshot);
    if (!concurrent || concurrent.preflight_binding !== token) throw error;
    return summarize(db,actor,concurrent);
  }
}

function publicAnchor(value: Anchor) {
  return { manifestDigest:value.manifestDigest, observationIds:value.observationIds, recordedAt:value.recordedAt };
}
async function summarize(db: WorkspaceDb, actor: AuthenticatedRequest, row: Stored, advance = false) {
  const project = row.project_id;
  const original = await getInvestigationDetail(db,actor,project,row.baseline_run_id);
  const target = await getInvestigationDetail(db,actor,project,row.candidate_run_id);
  const originalAnchor = JSON.parse(row.baseline_anchor) as Anchor;
  const candidateAnchor = await anchor(db,project,row.candidate_run_id);
  const freshBaselineAnchor = await anchor(db,project,row.baseline_run_id);
  const baselineCurrent = original.currentVerdict === 'contradicted' && original.verdictStatus === 'current-recorded' &&
    JSON.stringify(freshBaselineAnchor) === row.baseline_anchor;
  let policyCurrent = false;
  try {
    const before = await reviewedRule(db,project,String(original.obligation_id));
    const after = await reviewedRule(db,project,String(target.obligation_id));
    policyCurrent = before.policy === row.policy_digest && after.policy === row.policy_digest;
  } catch(error) {
    if (!(error instanceof WorkspaceError)) throw error;
  }
  const candidateCurrent = target.verdictStatus === 'current-recorded';
  const current = baselineCurrent && candidateCurrent && policyCurrent;
  const contextMatches = candidateAnchor !== null && digest(candidateAnchor.context) === row.context_digest;
  const final = target.status === 'complete' || target.status === 'cancelled' || target.status === 'failed';
  let recorded = row.result ? JSON.parse(row.result) as Record<string,unknown> : null;
  if (advance && !recorded && final) {
    const outcome = target.status === 'failed' || target.status === 'cancelled' ? target.status :
      !current ? 'stale' : target.currentVerdict === 'unresolved' || !candidateAnchor ? 'unresolved' :
      !contextMatches ? 'drift' : target.currentVerdict === 'supported' ? 'repaired-in-tested-scope' :
      target.currentVerdict === 'contradicted' ? 'still-violated' : 'unresolved';
    const result = {
      schemaVersion:1, outcome, scenario:row.scenario, evaluatorVersion:EVALUATOR_VERSION, policyDigest:row.policy_digest,
      comparisonContextDigest:row.context_digest, baselineRunId:row.baseline_run_id, candidateRunId:row.candidate_run_id,
      baselineRevision:row.baseline_revision, candidateRevision:row.candidate_revision,
      baseline:publicAnchor(originalAnchor), candidate:candidateAnchor?publicAnchor(candidateAnchor):null,
      recordedAt:new Date().toISOString()
    };
    await db.updateTable('repair_verifications').set({result:JSON.stringify(result)})
      .where('project_id','=',project).where('baseline_run_id','=',row.baseline_run_id)
      .where('candidate_snapshot_id','=',row.candidate_snapshot_id).where('result','is',null).execute();
    recorded = JSON.parse((await lookup(db,project,row.baseline_run_id,row.candidate_snapshot_id))!.result!);
  }
  return {
    candidateRunId:row.candidate_run_id, candidateSnapshotId:row.candidate_snapshot_id,
    status:recorded ? current ? recorded.outcome : 'stale' : final ? 'awaiting-record' : target.status,
    recorded
  };
}

export async function listRepairs(db: WorkspaceDb, actor: AuthenticatedRequest, project: string, run: string) {
  await requireProjectMembership(db,actor.user.id,project);
  const rows = await db.selectFrom('repair_verifications').where('project_id','=',project)
    .where('baseline_run_id','=',run).selectAll().execute();
  return Promise.all(rows.map(row=>summarize(db,actor,row)));
}

export async function advanceRepair(db: WorkspaceDb, actor: AuthenticatedRequest, project: string, run: string, snapshot: string) {
  const membership = await requireProjectMembership(db,actor.user.id,project);
  if (membership.role === 'viewer') throw new WorkspaceError('forbidden','Viewers may not advance verification.',403);
  const row = await lookup(db,project,run,snapshot);
  if (!row) throw new WorkspaceError('not-found','Repair verification was not found.',404);
  const detail = await getInvestigationDetail(db,actor,project,row.candidate_run_id);
  if (!row.result && ['running','planning','awaiting_runner'].includes(String(detail.status))) {
    if (detail.spent_steps === 0) {
      const original = await baseline(db,actor,project,run);
      const target = await candidate(db,project,original);
      if (preflightBinding(run,original,target) !== row.preflight_binding)
        throw blocked('The approved execution binding or evidence changed after preflight.');
    }
    await advanceInvestigation(db,actor,project,row.candidate_run_id);
  }
  return summarize(db,actor,row,true);
}
