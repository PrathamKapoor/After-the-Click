// Campaign · investigation engine.
//
// A deterministic, inspectable orchestration loop:
//   planning → experiment (runner job) → evaluation → revision/stop → finding
// The planner records what it knows, what it infers, what it needs to
// verify, and which authorized experiment would resolve the uncertainty.
// Inference providers may assist hypothesis generation elsewhere; this
// engine itself is deterministic and never treats model output as evidence.
import { randomUUID, createHash } from 'node:crypto';
import * as path from 'node:path';
import type { WorkspaceDb } from './db.ts';
import { WorkspaceError, appendAudit, requireProjectMembership, type AuthenticatedRequest } from './workspace.ts';
import { recommendExperiment } from './experiment-planner.ts';
import type { ObligationKind } from './obligations.ts';
import { approvedReadbacks, approvedHttp, type IndependentReadback, type HttpReadback } from './collector-binding.ts';
import { currentSourceDigestQuery, EVALUATOR_VERSION, evaluateObligation, type EvidenceRecordView, type Evaluation, type ResponseDurableIdentityMapping, type Verdict } from './obligations.ts';

const MAX_STEPS = 24;

export interface InvestigationPlan {
  obligationId: string;
  known: string[];
  inferred: string[];
  needsVerification: string[];
  experiments: { name: string; kind: 'comparison' | 'scenario' | 'collect_only'; description: string }[];
  stopConditions: string[];
}

export async function planInvestigation(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, obligationId: string, budgetCents: number): Promise<{ id: string; plan: InvestigationPlan }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not start investigations', 403);
  const obligation = await db.selectFrom('obligations').where('id', '=', obligationId).where('project_id', '=', projectId).selectAll().executeTakeFirst();
  if (!obligation) throw new WorkspaceError('not-found', 'Obligation not found', 404);
  const current=await db.selectFrom('obligations').select('id').where('id','=',obligation.id).where('project_id','=',projectId).where('snapshot_id','=',currentSourceDigestQuery(db,projectId,'id')).where('revision_digest','=',currentSourceDigestQuery(db,projectId)).executeTakeFirst();
  if(!current)throw new WorkspaceError('stale-obligation','A new investigation requires a current reviewed source. Historical receipts remain available.',409);
  const now = new Date().toISOString();
  const id = 'inv-' + randomUUID();
  const effect = safeEffect(obligation.predicate);
  const plan: InvestigationPlan = {
    obligationId,
    known: [
      'Obligation ' + obligation.kind + ' reviewed state: ' + obligation.review_state,
      'Bound to source snapshot digest ' + obligation.revision_digest.slice(0, 12) + '…',
      'Operation under investigation: ' + (obligation.operation ?? 'undeclared')
    ],
    inferred: [
      'Repetition of the interaction is the risk window for ' + effect,
      'Evidence collectors: database readback (primary) + HTTP responses (attempts only)'
    ],
    needsVerification: [
      'Whether a repeated attempt creates additional durable rows for ' + effect,
      'Whether the readback is complete enough to claim uniqueness'
    ],
    experiments: [
      {
        name: 'repetition-experiment',
        kind: 'comparison',
        description: 'Execute the interaction twice with the same correlation key; the second attempt simulates the retry path. Collect HTTP responses and durable readback after both attempts.'
      }
    ],
    stopConditions: [
      'Evidence establishes the verdict (contradicted or supported under a complete read).',
      'The step or cent budget is exhausted.',
      'The runner reports the job failed or the manifest was rejected.',
      'The investigation is cancelled by its owner.'
    ]
  };
  await db.insertInto('investigations_ext').values({
    id, project_id: projectId, obligation_id: obligationId,
    status: 'running', budget_cents: Math.max(0, Math.min(budgetCents, 100000)), spent_steps: 0,
    plan: JSON.stringify(plan), checkpoint: '{"phase":"start"}', conclusion: null, verdict: null,
    requested_by: actor.user.id, created_at: now, updated_at: now
  }).execute();
  await addStep(db, id, 0, 'plan', JSON.stringify({ known: plan.known, inferred: plan.inferred, needsVerification: plan.needsVerification, experiments: plan.experiments.map(experiment => experiment.name) }));
  await appendAudit(db, project.workspaceId, actor.user.id, 'investigation.started', id, JSON.stringify({ projectId, obligationId }));
  return { id, plan };
}

function safeEffect(predicateRaw: string): string {
  try {
    const parsed = JSON.parse(predicateRaw) as { effect?: string };
    return typeof parsed.effect === 'string' ? parsed.effect : 'the effect';
  } catch {
    return 'the effect';
  }
}

async function addStep(db: WorkspaceDb, investigationId: string, seq: number, kind: 'plan' | 'experiment' | 'evaluation' | 'revision' | 'stop', detail: string, jobId?: string, evidenceIds?: string[]): Promise<void> {
  // Per-investigation append ordinal: unique, monotonic, assigned atomically
  // alongside the step so replay cannot duplicate or reorder it. Separate from
  // seq (the budget counter) and from id (the immutable event identity).
  const existing = await db.selectFrom('investigation_steps').where('investigation_id', '=', investigationId).select('id').execute();
  const ordinal = existing.length + 1;
  await db.insertInto('investigation_steps').values({
    id: 'ist-' + randomUUID(), investigation_id: investigationId, seq, ordinal,
    kind, detail: detail.slice(0, 8000), job_id: jobId ?? null,
    evidence_ids: evidenceIds ? JSON.stringify(evidenceIds) : null,
    state: 'done', created_at: new Date().toISOString()
  }).execute();
}

export interface ExperimentSpec {
  /** Runner manifest for the repetition experiment; built by the platform. */
  manifest: {
    revisionDigest: string;
    scenario: string;
    isolation?: {mode:'trusted-local'}|{mode:'container-required';image:string;sourceDir:string;network:'none'};
    steps: { argv: string[]; timeoutMs?: number; maxBufferBytes?: number; producesEvidence?: { collector: string; scope: string; authority: string; uri: string; effectId?: string | undefined }[] }[];
    budgets: { totalTimeoutMs: number; maxBufferBytes: number };
  };
}

/** Builds the repetition-experiment manifest for the generic retry-probe
 *  target. The runner executes the fixture; collectors observe HTTP
 *  responses and durable SQLite readback. This is generic: the fixture
 *  target is an authorized local demonstration application, not baked-in
 *  logic for any specific customer app. `behavior` selects the fixture's
 *  idempotent (default) or duplicate (seeded mutant) mode. `effectId` binds
 *  every collected evidence record to the obligation's explicit effect. */
export function buildRepetitionExperiment(snapshotDigest: string, target: { argv: string[] }, correlationKey: string, behavior?: 'idempotent' | 'duplicate', effectId?: string, readback?: IndependentReadback | IndependentReadback[], budgetMs = 90000, http?: HttpReadback): ExperimentSpec {
  const argv = behavior === 'duplicate' ? [...target.argv, '--behavior', 'duplicate'] : [...target.argv];
  return {
    manifest: {
      revisionDigest: snapshotDigest,
      scenario: http?.scenario ?? 'repetition-experiment',
      steps: [
        {
          argv: [...argv, '--correlation-key', correlationKey],
          timeoutMs: Math.min(60000,budgetMs),
          producesEvidence: [
            ...(readback ? (Array.isArray(readback)?readback:[readback]).map(config=>({ collector: config.kind==='postgres-readback-v1'?'postgres':'sqlite', scope: 'runner-owned read-only scoped database readback'+(config.collectorId?':'+config.collectorId:''), authority: 'primary-record', uri: JSON.stringify(config), effectId })) : []),
            ...(http ? [{collector:'http',scope:'runner-observed request response attempts',authority:'response',uri:JSON.stringify(http),effectId}] : [])
          ]
        }
      ],
      budgets: { totalTimeoutMs: budgetMs, maxBufferBytes: 4 * 1024 * 1024 }
    }
  };
}

export interface StepOutcome {
  status: 'running' | 'awaiting_runner' | 'complete' | 'failed' | 'cancelled';
  verdict?: Verdict;
  currentVerdict?: Verdict | null;
  recordedVerdict?: Verdict | null;
  verdictStatus?: string;
  message: string;
  jobId?: string;
  spentSteps?: number;
}

const MAX_WALL_CLOCK_MS = 30 * 60 * 1000;

/** Atomic step claim (Build 24B). The claim writes a UNIQUE next-checkpoint
 *  (it embeds a fresh token) guarded by the previous spent_steps AND the
 *  exact previous checkpoint string, then verifies ownership by re-reading.
 *  Array lengths from driver update results are never trusted as affected-row
 *  counts; the re-read is the authoritative check across SQLite and
 *  PostgreSQL. Returns the re-read row when the claim was won. */
async function claimStep(db: WorkspaceDb, investigationId: string, seq: number, previousCheckpoint: string, nextCheckpoint: Record<string, unknown>): Promise<{ checkpoint: string; spent_steps: number } | null> {
  const nextJson = JSON.stringify(nextCheckpoint);
  const change=await db.updateTable('investigations_ext')
    .set({ spent_steps: seq + 1, checkpoint: nextJson, updated_at: new Date().toISOString() })
    .where('id', '=', investigationId)
    .where('spent_steps', '=', seq)
    .where('checkpoint', '=', previousCheckpoint)
    .where('status','in',['planning','running','awaiting_runner'])
    .executeTakeFirst();
  if (change.numUpdatedRows !== 1n) return null;
  const row = await db.selectFrom('investigations_ext')
    .where('id', '=', investigationId)
    .select(['checkpoint', 'spent_steps'])
    .executeTakeFirst();
  if (row && row.checkpoint === nextJson && row.spent_steps === seq + 1) {
    return { checkpoint: row.checkpoint, spent_steps: row.spent_steps };
  }
  return null;
}

/** Advances one investigation step (Build 24B/24C).
 *
 *  Polling is free: an awaiting_runner checkpoint whose job has not finished
 *  returns the current state WITHOUT claiming a step or consuming budget.
 *  Only meaningful transitions (queuing an experiment, evaluating evidence,
 *  revising, finishing) consume steps. Claims are atomic via checkpoint
 *  compare-and-swap with re-read verification. */
// There is no external action inside this transaction. Only the committed
// outbox job may be dispatched by the runner. A killed coordinator therefore
// rolls back its claim, budget charge and proposed publications as one unit.
async function atomic<T>(db: WorkspaceDb, fn:(trx: WorkspaceDb)=>Promise<T>): Promise<T> {
  return db.isTransaction ? fn(db) : db.transaction().execute(fn);
}
export async function advanceInvestigation(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, investigationId: string): Promise<StepOutcome> {
  return atomic(db,trx=>advanceInTransaction(trx,actor,projectId,investigationId));
}
async function advanceInTransaction(db:WorkspaceDb,actor:AuthenticatedRequest,projectId:string,investigationId:string):Promise<StepOutcome>{
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not mutate investigations', 403);
  const investigation = await db.selectFrom('investigations_ext').where('id', '=', investigationId).where('project_id', '=', projectId).selectAll().executeTakeFirst();
  if (!investigation) throw new WorkspaceError('not-found', 'Investigation not found', 404);
  if (investigation.status === 'cancelled') return { status: 'cancelled', message: 'The investigation was cancelled.', spentSteps: investigation.spent_steps };
  if (investigation.status === 'complete' || investigation.status === 'failed') {
    const detail=await getInvestigationDetail(db,actor,projectId,investigationId);
    const current=(detail.currentVerdict??null) as Verdict|null;
    const recorded=(investigation.verdict??null) as Verdict|null;
    return {status:investigation.status,verdict:current??undefined,currentVerdict:current,recordedVerdict:recorded,verdictStatus:String(detail.verdictStatus),
      message:detail.verdictStatus==='current-recorded'?(investigation.conclusion??''):'Historical outcome retained; current evidence no longer verifies it.',spentSteps:investigation.spent_steps};
  }
  // Wall-clock budget: checked before any claim, charged to nobody.
  if (Date.now() - Date.parse(investigation.created_at) > MAX_WALL_CLOCK_MS) {
    await finish(db, investigation.id, 'unresolved', 'Wall-clock budget exhausted before the uncertainty was resolved.', project.workspaceId, actor.user.id);
    return { status: 'complete', verdict: 'unresolved', message: 'Wall-clock budget exhausted; the investigation stopped without a verdict.', spentSteps: investigation.spent_steps };
  }
  if (investigation.spent_steps >= MAX_STEPS) {
    await finish(db, investigation.id, 'unresolved', 'Step budget exhausted before the uncertainty was resolved.', project.workspaceId, actor.user.id);
    return { status: 'complete', verdict: 'unresolved', message: 'Step budget exhausted; the investigation stopped without a verdict.', spentSteps: investigation.spent_steps };
  }
  const seq = investigation.spent_steps;
  const checkpointRaw = investigation.checkpoint ?? '{"phase":"start"}';
  const checkpoint = JSON.parse(checkpointRaw) as { phase: string; jobId?: string; correlationKey?: string };
  // The phase the claim routes to: evaluating when a terminal job was just
  // observed; otherwise the checkpoint's own phase.
  let effectivePhase = checkpoint.phase;

  // Build 24B: a mid-execution marker means another advance call is already
  // performing this step. Reporting is free — never a second claim.
  if (checkpoint.phase.startsWith('executing:')) {
    return { status: investigation.status as StepOutcome['status'], message: 'A previous advance call is still executing the ' + checkpoint.phase.slice('executing:'.length) + ' step; its outcome will appear in the timeline.', spentSteps: seq };
  }

  // Build 24C: an awaiting_runner checkpoint whose job has not finished is a
  // free poll — no claim, no spent-step increment, no budget consumption.
  if (checkpoint.phase === 'awaiting_runner') {
    const jobId = checkpoint.jobId as string;
    const job = await db.selectFrom('execution_jobs').where('id', '=', jobId).select(['status', 'failure']).executeTakeFirst();
    if (!job) return { status: 'awaiting_runner', message: 'Waiting for the experiment job.', jobId, spentSteps: seq };
    if (job.status === 'queued' || job.status === 'leased' || job.status === 'running') {
      return { status: 'awaiting_runner', message: 'The experiment is ' + job.status + '; waiting is free and consumes no investigation budget.', jobId, spentSteps: seq };
    }
    // The job reached a terminal state: claim the evaluation transition.
    const claimed = await claimStep(db, investigation.id, seq, checkpointRaw, { phase: 'evaluating', jobId, correlationKey:checkpoint.correlationKey });
    if (!claimed) {
      const current = await db.selectFrom('investigations_ext').where('id', '=', investigation.id).select(['status', 'verdict', 'conclusion', 'checkpoint', 'spent_steps']).executeTakeFirst();
      return { status: (current?.status ?? investigation.status) as StepOutcome['status'], recordedVerdict: (current?.verdict ?? null) as Verdict | null, verdictStatus:'historical-check-detail', message: 'Another advance call claimed the evaluation; current state: ' + (current?.conclusion ?? current?.status ?? 'unchanged') + '.', spentSteps: current?.spent_steps };
    }
    effectivePhase = 'evaluating';
  } else {
    // Meaningful transitions claim the step before doing work. The claimed
    // checkpoint marks the phase as executing so concurrent callers observe
    // an in-progress step instead of claiming it twice.
    const claimed = await claimStep(db, investigation.id, seq, checkpointRaw, { phase: 'executing:' + checkpoint.phase, token: randomUUID() });
    if (!claimed) {
      const current = await db.selectFrom('investigations_ext').where('id', '=', investigation.id).select(['status', 'verdict', 'conclusion', 'checkpoint', 'spent_steps']).executeTakeFirst();
      return { status: (current?.status ?? investigation.status) as StepOutcome['status'], recordedVerdict: (current?.verdict ?? null) as Verdict | null, verdictStatus:'historical-check-detail', message: 'Another advance call claimed this step; current state: ' + (current?.conclusion ?? current?.status ?? 'unchanged') + '.', spentSteps: current?.spent_steps };
    }
  }

  if (effectivePhase === 'start') {
    // Build and queue the repetition experiment.
    const obligation = await db.selectFrom('obligations').where('id', '=', investigation.obligation_id).where('project_id','=',projectId).select(['predicate', 'revision_digest', 'effect_id','operation','review_state','kind','snapshot_id']).select(currentSourceDigestQuery(db,projectId,'id').as('current_snapshot_id')).select(currentSourceDigestQuery(db,projectId).as('current_revision_digest')).executeTakeFirst();
    if (!obligation) { await finish(db, investigation.id, 'unresolved', 'Obligation vanished before the experiment could run; stopping as unresolved.', project.workspaceId, actor.user.id); return { status: 'failed', message: 'Obligation missing.' }; }
    if(obligation.current_revision_digest!==obligation.revision_digest||obligation.snapshot_id!==obligation.current_snapshot_id){
      await finish(db,investigation.id,'unresolved','Source changed after planning; no new dispatch is authorized by the old review.',project.workspaceId,actor.user.id);
      return {status:'complete',verdict:'unresolved',message:'Review the new source before starting another experiment.'};
    }
    if (!obligation.effect_id || obligation.review_state !== 'approved') {
      await finish(db, investigation.id, 'unresolved', 'The obligation has no reviewed effect binding; the investigation refuses to guess which evidence would apply. Approve the obligation so an explicit effect identity is bound, then restart.', project.workspaceId, actor.user.id);
      return { status: 'complete', verdict: 'unresolved', message: 'Missing effect binding; evaluation would refuse the evidence anyway.' };
    }
    // Build 19: the experiment binds to the approved execution binding for
    // this exact revision. Without one, the investigation stops and explains
    // what is missing — the bundled sample target is never a silent
    // substitute for an authorized application binding. The sample target is
    // permitted only when this project is explicitly flagged as the sample
    // project (ATC_SAMPLE_PROJECT matches the project id).
    const binding = await db.selectFrom('execution_bindings')
      .where('project_id', '=', projectId)
      .where('revision_digest', '=', obligation.revision_digest)
      .where('status', '=', 'approved')
      .where('consent', '=', 1)
      .orderBy('updated_at', 'desc')
      .selectAll()
      .executeTakeFirst();
    const sampleAllowed = !process.env.VERCEL && !process.env.VERCEL_ENV && process.env.ATC_SAMPLE_PROJECT === projectId;
    // The runner executes from a disposable work directory, so the binding's
    // startup manifest is resolved to absolute paths here, by the platform.
    // Bare executable names (node, python) stay untouched for PATH lookup;
    // only path-like arguments are anchored to the platform's checkout.
    const target = binding
      ? (JSON.parse(binding.startup_manifest) as string[]).map((part, index) => {
          if (index !== 1 || !/[\\/]/.test(part)) return part;
          return path.isAbsolute(part) ? part : path.resolve(process.cwd(), part);
        })
      : sampleAllowed
        ? (process.env.ATC_PROBE_TARGET ? process.env.ATC_PROBE_TARGET.split(' ').filter(Boolean) : ['node', resolveProbeTarget()])
        : null;
    if (!target) {
      await finish(db, investigation.id, 'unresolved', 'No approved execution binding exists for this project at revision ' + obligation.revision_digest.slice(0, 12) + '… and this project is not the labelled sample project. Create and approve an execution binding (startup manifest, readiness check, collector configuration, consent) before investigating; the bundled sample target is never substituted silently.', project.workspaceId, actor.user.id);
      return { status: 'complete', verdict: 'unresolved', message: 'Missing execution binding for this exact application revision.' };
    }
    const correlationKey = randomUUID();
    const operation = obligation.operation ?? safeEffect(obligation.predicate);
    const readback = binding ? approvedReadbacks(binding.collector_config, correlationKey, operation) : [];
    const http = binding ? approvedHttp(binding.collector_config,binding.authorized_endpoints,correlationKey,operation) : undefined;
    // Invalid explicitly requested direct HTTP configuration is never silently downgraded to arbitrary child execution.
    let requestedHttp=false,malformedReadbacks=false;
    try {const config=JSON.parse(binding?.collector_config??'{}');requestedHttp=config?.http!==undefined;malformedReadbacks=config?.readbacks!==undefined&&(!Array.isArray(config.readbacks)||config.readbacks.length!==readback.length);}catch { /* legacy config */ }
    if(malformedReadbacks){await finish(db,investigation.id,'unresolved','Approved independent collector list is malformed or ambiguous.',project.workspaceId,actor.user.id);return {status:'complete',verdict:'unresolved',message:'Invalid independent collector list.'};}
    if(requestedHttp && !http) {await finish(db,investigation.id,'unresolved','Direct HTTP requires exact reviewed loopback endpoint and valid bounded request configuration.',project.workspaceId,actor.user.id);return {status:'complete',verdict:'unresolved',message:'Invalid approved HTTP collector configuration.'};}
    if (http) {
      const scope={effectId:obligation.effect_id,operation,revisionDigest:obligation.revision_digest};
      const scenario=http.scenario??'sequential-retry';
      const requiredBudget=(scenario==='normal-success'?1:2)*http.timeoutMs;
      const evidenceKinds: import('./experiment-planner.ts').PlannerEvidenceKind[]=['durable-records','response','terminal'];
      if(scenario!=='normal-success')evidenceKinds.push('retry-pair');
      if(scenario==='double-click'||scenario==='concurrent-retries')evidenceKinds.push('dispatch-overlap');
      if(scenario==='response-loss'||scenario==='precommit-failure')evidenceKinds.push('fault-observation');
      const recommendation=recommendExperiment({scope,obligationKind:obligation.kind as ObligationKind,
        capabilities:readback.length ? [{id:binding!.id+':'+scenario,scenario,...scope,
          collectorIds:[...readback.map(r=>r.collectorId??'sqlite'),'http'],evidenceKinds,
          estimated:{steps:1,costCents:0,timeoutMs:requiredBudget},permission:'approved'}] : [],
        remaining:{steps:MAX_STEPS-seq,costCents:investigation.budget_cents,timeoutMs:binding?.runtime_budget_ms??90000},
        desiredScenarios:[scenario]});
      // An intentionally withheld primary collector may still exercise the
      // approved HTTP pair, but no plan claims it can resolve durability.
      await addStep(db,investigation.id,seq,'plan',JSON.stringify({recommendation,limitedObservation:recommendation.status!=='selected'}));
      if(recommendation.status!=='selected' && readback.length) {
        await finish(db,investigation.id,'unresolved',recommendation.reason,project.workspaceId,actor.user.id);
        return {status:'complete',verdict:'unresolved',message:recommendation.reason};
      }
    }
    const experiment = buildRepetitionExperiment(obligation.revision_digest, { argv: target }, correlationKey, undefined, obligation.effect_id, readback, binding?.runtime_budget_ms ?? 90000,http);
    try {
      const config=JSON.parse(binding?.collector_config??'{}');
      if(config.isolation!==undefined){
        const iso=config.isolation;
        if(iso?.mode==='trusted-local'&&Object.keys(iso).length===1)experiment.manifest.isolation={mode:'trusted-local'};
        else if(iso?.mode==='container-required'&&iso.network==='none'&&typeof iso.image==='string'&&/^sha256:[a-f0-9]{64}$/.test(iso.image)&&typeof iso.sourceDir==='string'&&path.isAbsolute(iso.sourceDir))experiment.manifest.isolation={mode:'container-required',network:'none',image:iso.image,sourceDir:iso.sourceDir};
        else {await finish(db,investigation.id,'unresolved','Invalid approved isolation policy; execution not started.',project.workspaceId,actor.user.id);return {status:'complete',verdict:'unresolved',message:'Invalid isolation approval.'};}
      }
    }catch{/* legacy collector list */}
    // The same failure schedule must compare across safe and mutant releases.
    const manifestDigest = JSON.stringify(experiment.manifest);
    const jobId = 'job-' + randomUUID();
    const manifestJson = JSON.stringify(experiment.manifest);
    const queued = await atomic(db,async trx => {
      // Claim the investigation row before the job is published: cancellation
      // either wins first (no job), or sees the committed job in the checkpoint.
      const changed = await trx.updateTable('investigations_ext').set({
        status: 'awaiting_runner',
        checkpoint: JSON.stringify({phase:'awaiting_runner',jobId,correlationKey}),
        updated_at:new Date().toISOString()
      }).where('id','=',investigation.id).where('status','in',['planning','running','awaiting_runner'])
        .where('spent_steps','=',seq+1)
        .where(eb=>eb.exists(trx.selectFrom('obligations').select('id').where('id','=',investigation.obligation_id).where('project_id','=',projectId)
          .where('review_state','=','approved').where('snapshot_id','=',currentSourceDigestQuery(trx,projectId,'id')).where('revision_digest','=',currentSourceDigestQuery(trx,projectId))))
        .executeTakeFirst();
      if(changed.numUpdatedRows!==1n)return false;
      await trx.insertInto('execution_jobs').values({
        id:jobId,project_id:projectId,runner_id:null,kind:'comparison',
        manifest:manifestJson,manifest_digest:hashOf(manifestJson),status:'queued',
        requested_by:actor.user.id,requested_at:new Date().toISOString()
      }).execute();
      await addStep(trx,investigation.id,seq,'experiment',JSON.stringify({queued:jobId,manifestDigest:hashOf(manifestJson),correlationKey}),jobId);
      return true;
    });
    if (!queued) {
      const latest=await db.selectFrom('investigations_ext').where('id','=',investigation.id).select('status').executeTakeFirst();
      if(latest?.status==='running'||latest?.status==='planning'){
        await finish(db,investigation.id,'unresolved','Review or source changed before dispatch; no job was published.',project.workspaceId,actor.user.id);
        return {status:'complete',verdict:'unresolved',message:'Review changed before dispatch.',spentSteps:seq+1};
      }
      return {status:latest?.status==='awaiting_runner'?'awaiting_runner':'cancelled',message:'Investigation changed before this experiment could be queued.',spentSteps:seq+1};
    }
    return { status: 'awaiting_runner', message: 'Repetition experiment queued; waiting for an authorized runner to lease and execute it.', jobId, spentSteps: seq + 1 };
  }

  if (effectivePhase === 'evaluating') {
    const jobId = checkpoint.jobId as string;
    const job = await db.selectFrom('execution_jobs').where('id', '=', jobId).select(['status', 'result', 'failure', 'manifest','manifest_digest']).executeTakeFirst();
    if (!job) { await finish(db, investigation.id, 'unresolved', 'The experiment job disappeared before completion; stopping as unresolved.', project.workspaceId, actor.user.id); return { status: 'failed', message: 'Job missing.', spentSteps: seq + 1 }; }
    if (job.status === 'cancelled') {
      await finish(db, investigation.id, 'unresolved', 'The experiment was cancelled before it produced evidence.', project.workspaceId, actor.user.id, undefined, jobId, 'cancelled');
      return { status: 'cancelled', message: 'Experiment cancelled; investigation stopped as unresolved.', spentSteps: seq + 1 };
    }
    if (job.status === 'failed') {
      await finish(db, investigation.id, 'unresolved', 'The experiment failed at runtime: ' + (job.failure ?? 'unknown failure'), project.workspaceId, actor.user.id);
      return { status: 'complete', verdict: 'unresolved', message: 'Experiment failed: ' + (job.failure ?? ''), spentSteps: seq + 1 };
    }
    if (job.status !== 'complete') {
      // Raced with a runner that has not finished yet; report without spending.
      return { status: 'awaiting_runner', message: 'The experiment is ' + job.status + '.', jobId, spentSteps: seq + 1 };
    }
    // Evaluate evidence.
    const evidence = (await db.selectFrom('evidence_records').where('job_id', '=', jobId).selectAll().execute()) as unknown as Array<Record<string, unknown>>;
    const views: EvidenceRecordView[] = evidence.flatMap(record => {
      // A persisted receipt must supply its own exact provenance. The row's
      // foreign key is not proof that its observation originated in this run.
      const rawPayload=String(record.payload);
      let payload:Record<string,unknown>;
      try {const parsed=JSON.parse(rawPayload); if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return []; payload=parsed;}
      catch {return [];}
      return [{
        id:String(record.id),collector:String(record.collector),
        authority:record.authority as EvidenceRecordView['authority'],
        completeness:record.completeness as EvidenceRecordView['completeness'],
        scope:String(record.run_id??record.scope??'unknown'),
        payloadDigest:String(record.payload_digest),rawPayload,
        sourceRevisionDigest:typeof record.source_identity==='string'?record.source_identity:undefined,
        runId:typeof record.run_id==='string'?record.run_id:undefined,
        withdrawn:record.withdrawn_at!==null,payload,recordedAt:String(record.recorded_at),
        effectId:typeof record.effect_id==='string'?record.effect_id:undefined
      }];
    });
    const obligationRow = await db.selectFrom('obligations').where('id', '=', investigation.obligation_id).where('project_id','=',projectId).select(['predicate', 'effect_id','operation','kind','revision_digest']).executeTakeFirst();
    let actualRevisionDigest:string|undefined;
    try {
      const parsed=JSON.parse(job.manifest);
      if(hashOf(job.manifest)===job.manifest_digest&&typeof parsed.revisionDigest==='string'&&/^[a-f0-9]{64}$/.test(parsed.revisionDigest))actualRevisionDigest=parsed.revisionDigest;
    } catch {/* invalid manifest, evaluator abstains */}
    const expectedRevisionDigest=obligationRow?.revision_digest;
    const triggerEvidenceIds=views.filter(view=>view.authority==='response'&&!view.withdrawn&&view.sourceRevisionDigest===expectedRevisionDigest&&view.runId===jobId&&hashOf(view.rawPayload??'')===view.payloadDigest&&view.payload.collectorProtocol==='http-readback-v1'&&view.payload.correlationKey===checkpoint.correlationKey&&view.payload.operation===obligationRow?.operation&&Array.isArray(view.payload.attempts)&&view.payload.attempts.some(attempt=>attempt&&typeof attempt==='object'&&Number.isInteger(attempt.status)&&attempt.status>=200&&attempt.status<300)).map(view=>view.id);
    const triggerEstablished=triggerEvidenceIds.length?true:undefined;
    // F02: derive the expected attempt set from the approved immutable schedule
    // recorded in the binding's collector config, keyed by attempt number.
    const scenarioAttempts: Record<string, number> = { 'normal-success': 1, 'sequential-retry': 2, 'double-click': 2, 'concurrent-retries': 3, 'response-loss': 2, 'precommit-failure': 2 };
    let expectedAttempts: number | undefined;
    let identityMapping: ResponseDurableIdentityMapping | undefined;
    const bindingForEval = obligationRow?.revision_digest ? await db.selectFrom('execution_bindings')
      .where('project_id', '=', projectId)
      .where('revision_digest', '=', obligationRow.revision_digest)
      .where('status', '=', 'approved')
      .where('consent', '=', 1)
      .orderBy('updated_at', 'desc')
      .selectAll()
      .executeTakeFirst() : undefined;
    try {
      const cfg = JSON.parse(bindingForEval?.collector_config ?? '{}');
      const scenario = (cfg.http && typeof cfg.http.scenario === 'string') ? cfg.http.scenario : 'sequential-retry';
      expectedAttempts = scenarioAttempts[scenario] ?? 2;
      // F01: reviewed response→durable identity mapping from the binding's
      // declared response outcome field and durable id column.
      if (typeof cfg.http?.outcomeIdField === 'string' && cfg.http.outcomeIdField.trim() && typeof cfg.sqlite?.idColumn === 'string' && cfg.sqlite.idColumn.trim()) {
        identityMapping = {
          responseField: cfg.http.outcomeIdField,
          durableField: cfg.sqlite.idColumn,
          responseNamespace: 'public-confirmation-code',
          durableNamespace: 'private-primary-key',
          deterministicMapping: 'none'
        };
      }
    } catch { /* legacy binding config: no schedule-derived attempts or identity mapping */ }
    const evaluation = evaluateObligation(obligationRow?.predicate ?? '{}', views, {
      expectedRevisionDigest:expectedRevisionDigest??'missing',actualRevisionDigest,effectId:obligationRow?.effect_id??undefined,
      correlationScope:jobId,correlationKey:checkpoint.correlationKey,triggerEstablished,triggerEvidenceIds,
      operation:obligationRow?.operation??(obligationRow?safeEffect(obligationRow.predicate):undefined),...({obligationKind:obligationRow?.kind} as object),expectedAttempts,identityMapping
    });
    await addStep(db, investigation.id, seq, 'evaluation', JSON.stringify({ evaluatorVersion: evaluation.evaluatorVersion, verdict: evaluation.verdict, reason: evaluation.reason, countedRows: evaluation.countedRows, usedEvidence: evaluation.usedEvidence, limitations: evaluation.limitations }), jobId, evaluation.usedEvidence);
    if (evaluation.verdict === 'contradicted') {
      await finish(db, investigation.id, 'contradicted', evaluation.reason, project.workspaceId, actor.user.id, evaluation, jobId);
      return { status: 'complete', verdict: 'contradicted', message: evaluation.reason, spentSteps: seq + 1 };
    }
    if (evaluation.verdict === 'supported') {
      await finish(db, investigation.id, 'supported', evaluation.reason, project.workspaceId, actor.user.id, evaluation, jobId);
      return { status: 'complete', verdict: 'supported', message: evaluation.reason, spentSteps: seq + 1 };
    }
    // An incomplete or conflicting observation is not authority to repeat
    // the user's action. Reconciliation or a separately approved fresh run,
    // with a new scope, must be explicit. The recorded uncertainty survives.
    const reason=evaluation.reason+' No automatic redispatch: review an additional independent source or approve a fresh isolated investigation.';
    await finish(db,investigation.id,'unresolved',reason,project.workspaceId,actor.user.id,evaluation,jobId);
    return {status:'complete',verdict:'unresolved',message:reason,spentSteps:seq+1};
  }

  await finish(db, investigation.id, 'unresolved', 'Unknown checkpoint phase; stopping safely.', project.workspaceId, actor.user.id);
  return { status: 'complete', verdict: 'unresolved', message: 'Unknown checkpoint; stopped as unresolved.', spentSteps: seq + 1 };
}

function hashOf(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** The bundled demonstration target ships with the platform; the manifest
 *  pins its absolute path so runners can execute it from any work directory. */
function resolveProbeTarget(): string {
  
  return path.resolve(process.cwd(), 'fixtures', 'retry-probe-target.mjs');
}

async function finish(db: WorkspaceDb, investigationId: string, verdict: Verdict, conclusion: string, workspaceId: string, actorId: string, evaluation?: Evaluation, jobId?: string, terminalStatus: 'complete' | 'cancelled' = 'complete'): Promise<void> {
  await atomic(db,async trx => {
    // A reread of matching status cannot prove the writer won. Require one
    // affected row, then append all terminal evidence in the same transaction.
    const won = await trx.updateTable('investigations_ext').set({
      status:terminalStatus,verdict,conclusion,checkpoint:JSON.stringify({phase:'done'}),
      updated_at:new Date().toISOString()
    }).where('id','=',investigationId).where('status','in',['planning','running','awaiting_runner']).executeTakeFirst();
    if(won.numUpdatedRows!==1n)return;
    const investigation = await trx.selectFrom('investigations_ext').where('id','=',investigationId)
      .select(['project_id','obligation_id','spent_steps']).executeTakeFirstOrThrow();
    await addStep(trx,investigationId,(investigation.spent_steps??0)+1,'stop',JSON.stringify({verdict,conclusion}),jobId,evaluation?.usedEvidence);
    await appendAudit(trx,workspaceId,actorId,'investigation.finished',investigationId,JSON.stringify({verdict}));
    if(verdict!=='unresolved')await recordFinding(trx,investigationId,investigation.project_id,investigation.obligation_id,verdict,conclusion,evaluation,jobId);
  });

}

export async function recordFinding(db: WorkspaceDb, investigationId: string, projectId: string, obligationId: string, verdict: Verdict, observedBehavior: string, evaluation?: Evaluation, jobId?: string): Promise<string> {
  const obligation = await db.selectFrom('obligations').where('id', '=', obligationId).select(['title', 'description', 'limitations', 'revision_digest', 'predicate']).executeTakeFirst();
  // Bind the exact receipt digests at the moment the finding is recorded. The
  // evidence foreign key alone cannot detect missing or replaced observations.
  const citedIds=[...new Set(evaluation?.usedEvidence??[])];
  const citedJob=jobId?await db.selectFrom('execution_jobs').where('id','=',jobId).where('project_id','=',projectId).select(['manifest_digest']).executeTakeFirst():undefined;
  const citedRows=jobId&&citedIds.length?await db.selectFrom('evidence_records').where('job_id','=',jobId).where('id','in',citedIds)
    .select(['id','payload_digest','source_identity','run_id','effect_id','collector','authority','completeness']).execute():[];
  const severity = verdict === 'contradicted' ? 'major' : 'informational';
  const id = 'fnd-' + randomUUID();
  await db.insertInto('findings').values({
    id, investigation_id: investigationId, project_id: projectId,
    title: (verdict === 'contradicted' ? 'Scoped durable effect contradicts obligation: ' : 'Scoped durable records support obligation: ') + (obligation?.title ?? 'obligation'),
    severity, verdict,
    obligation_id: obligationId,
    expected_behavior: obligation?.description ?? '',
    observed_behavior: observedBehavior,
    evidence_refs: JSON.stringify({ version:2,evaluation:evaluation??null,jobId:jobId??null,manifestDigest:citedJob?.manifest_digest??null,receipts:citedRows }),
    revision_digest: obligation?.revision_digest ?? '',
    limitations: obligation?.limitations ?? '',
    remediation: verdict === 'contradicted'
      ? 'Hypothesis (unverified): make the effect idempotent with a uniqueness constraint or idempotency-key deduplication before the write, and return the original outcome on retries.'
      : 'No contradiction observed in the scoped evidence; this is not universal safety certification.',
    remediation_verified: 0,
    created_at: new Date().toISOString()
  }).execute();
  return id;
}

export async function cancelInvestigation(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, investigationId: string): Promise<{ status: string }> {
  const project = await requireProjectMembership(db, actor.user.id, projectId);
  if (project.role === 'viewer') throw new WorkspaceError('forbidden', 'Viewers may not mutate investigations', 403);
  return db.transaction().execute(async trx => {
    // Lock/transition first, then use the checkpoint from the winning state.
    // A queue publisher holds the same row until its job+checkpoint commit.
    const changed = await trx.updateTable('investigations_ext')
      .set({status:'cancelled',conclusion:'Cancelled by the owner before completion.',updated_at:new Date().toISOString()})
      .where('id','=',investigationId).where('project_id','=',projectId)
      .where('status','in',['planning','running','awaiting_runner']).executeTakeFirst();
    const investigation = await trx.selectFrom('investigations_ext').where('id','=',investigationId)
      .where('project_id','=',projectId).select(['status','checkpoint']).executeTakeFirst();
    if(!investigation)throw new WorkspaceError('not-found','Investigation not found',404);
    if(changed.numUpdatedRows!==1n){
      if(investigation.status==='cancelled')return {status:'cancelled'};
      throw new WorkspaceError('invalid-input','Investigation already finished',400);
    }
    const checkpoint = JSON.parse(investigation.checkpoint??'{}') as {jobId?:string};
    if(checkpoint.jobId)await trx.updateTable('execution_jobs').set({status:'cancelled',completed_at:new Date().toISOString()})
      .where('id','=',checkpoint.jobId).where('project_id','=',projectId)
      .where('status','in',['queued','leased','running']).execute();
    await appendAudit(trx,project.workspaceId,actor.user.id,'investigation.cancelled',investigationId,JSON.stringify({projectId}));
    return {status:'cancelled'};
  });

}

export async function getInvestigationDetail(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, investigationId: string): Promise<Record<string, unknown>> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const investigation = await db.selectFrom('investigations_ext').where('id', '=', investigationId).where('project_id', '=', projectId).selectAll().executeTakeFirst();
  if (!investigation) throw new WorkspaceError('not-found', 'Investigation not found', 404);
  const steps = (await db.selectFrom('investigation_steps').where('investigation_id', '=', investigationId).orderBy('ordinal').orderBy('created_at', 'asc').select(['id', 'seq', 'ordinal', 'kind', 'detail', 'job_id', 'evidence_ids', 'state', 'created_at']).execute()) as unknown as Record<string, unknown>[];
  const findings = (await db.selectFrom('findings').where('investigation_id', '=', investigationId).where('project_id','=',projectId).select(['id', 'title', 'severity', 'verdict', 'expected_behavior', 'observed_behavior', 'limitations', 'remediation', 'remediation_verified', 'created_at','superseded_at','superseded_reason','evidence_refs','revision_digest']).execute()) as unknown as Record<string, unknown>[];
  const requestedJobs=[...new Set(steps.map(step=>step.job_id).filter((id):id is string=>typeof id==='string'))];
  const projectJobs=requestedJobs.length?await db.selectFrom('execution_jobs').where('project_id','=',projectId).where('id','in',requestedJobs).select(['id','manifest','manifest_digest','status']).execute():[];
  const jobs=projectJobs.map(job=>job.id);
  const rawReceipts=jobs.length?await db.selectFrom('evidence_records').where('job_id','in',jobs)
    .select(['id','job_id','collector','collector_version','scope','authority','completeness','source_identity','run_id','recorded_at','payload_digest','withdrawn_at','withdrawal_reason','effect_id','payload']).execute():[];
  const observerAttempts = rawReceipts.flatMap(row => {
    if (row.collector !== 'http' || row.authority !== 'response' || row.withdrawn_at !== null ||
      hashOf(row.payload) !== row.payload_digest) return [];
    const payload = safeJson(row.payload) as {attemptsMeta?: unknown[]; failureMechanism?: unknown};
    if (!Array.isArray(payload?.attemptsMeta)) return [];
    return payload.attemptsMeta.flatMap(raw => {
      if (!raw || typeof raw !== 'object') return [];
      const meta = raw as Record<string,unknown>;
      if (typeof meta.attempt !== 'number' || !Number.isSafeInteger(meta.attempt) || meta.attempt < 1 ||
        typeof meta.status !== 'number' || !Number.isInteger(meta.status) ||
        meta.status < 100 || meta.status > 599) return [];
      const nanos = (value:unknown) => typeof value==='string' && /^\d{1,30}$/.test(value) ? value : null;
      return [{receiptId:row.id, attempt:meta.attempt, httpStatus:meta.status,
        dispatchedNs:nanos(meta.dispatchedNs), observedNs:nanos(meta.observedNs),
        injectedResponseLoss:meta.attempt===1 && payload.failureMechanism==='injected runner-withhold-after-commit-v1'}];
    });
  });
  const receipts=rawReceipts.map(({payload,...receipt})=>{
    const observation=safeJson(payload) as {collectorId?:string;observedAtBefore?:string;observedAtAfter?:string;operation?:string;correlationKey?:string;scenario?:string;failureMechanism?:string;boundary?:unknown;event?:string};
    return {...receipt,collectorId:observation?.collectorId??receipt.collector,observedAtBefore:observation?.observedAtBefore,observedAtAfter:observation?.observedAtAfter,operation:observation?.operation,correlationKey:observation?.correlationKey,scenario:observation?.scenario,failureMechanism:observation?.failureMechanism,boundary:observation?.boundary,event:observation?.event};
  });
  const superseded=findings.some(f=>f.superseded_at!==null);
  const integrityProblems:string[]=[];
  // Only a current supported/contradicted finding with a complete, intact
  // cited receipt set is current. Never rewrite the historical outcome.
  if(investigation.verdict==='supported'||investigation.verdict==='contradicted'){
    if(!findings.length)integrityProblems.push('Recorded finding missing.');
    for(const finding of findings){
      const ref=safeJson(String(finding.evidence_refs)) as {version?:number;jobId?:string;manifestDigest?:string;evaluation?:{usedEvidence?:string[]};receipts?:Record<string,unknown>[]};
      const cited=ref?.evaluation?.usedEvidence;
      const job=projectJobs.find(j=>j.id===ref?.jobId);
      let jobRevision:unknown;
      try{if(job?.status==='complete'&&hashOf(job.manifest)===job.manifest_digest)jobRevision=JSON.parse(job.manifest).revisionDigest;}catch{}
      if(ref?.version!==2||!Array.isArray(cited)||!cited.length||!Array.isArray(ref.receipts)||jobRevision!==finding.revision_digest||!ref.manifestDigest||ref.manifestDigest!==job?.manifest_digest){
        integrityProblems.push('Finding '+finding.id+' lacks a complete revision-bound receipt anchor.');continue;
      }
      for(const id of new Set(cited)){
        const anchor=ref.receipts.find(r=>r.id===id);
        const row=rawReceipts.find(r=>r.id===id&&r.job_id===ref.jobId);
        if(!anchor||!row||row.withdrawn_at!==null||hashOf(row.payload)!==row.payload_digest||
            row.source_identity!==finding.revision_digest||row.run_id!==ref.jobId||
            ['payload_digest','source_identity','run_id','effect_id','collector','authority','completeness'].some(k=>(row as unknown as Record<string,unknown>)[k]!==anchor[k])){
          integrityProblems.push('Cited evidence '+id+' is missing, withdrawn, changed or outside scope.');
        }
      }
    }
  }
  const cp=safeJson(investigation.checkpoint??'{}') as {phase?:string};
  const phase=investigation.status==='cancelled'?'cancelled':cp?.phase??'unknown';
  const decision=phase==='start'?'verify-approval-before-dispatch':phase==='awaiting_runner'?'wait-for-scoped-runner':
    phase==='cancelled'?'stop-without-rollback':phase==='done'?'stop-and-revalidate-cited-evidence':'inspect-checkpoint';
  const reasons=phase==='awaiting_runner'?['The job is already queued or leased. Poll its outcome without creating a second action.']:
    phase==='cancelled'?['Cancelled. A committed effect may survive; reconciliation is a separate permission.']:
    phase==='done'?[investigation.conclusion??'No further action is scheduled.']:
    ['Only the exact reviewed application and collector binding can authorize an action.'];
  const adaptiveState={schemaVersion:1,phase,decision,reasons,attempts:{used:requestedJobs.length,max:Math.max(1,requestedJobs.length)},steps:{used:investigation.spent_steps,max:MAX_STEPS},deadline:new Date(Date.parse(investigation.created_at)+MAX_WALL_CLOCK_MS).toISOString(),
    currentVerdict:superseded||integrityProblems.length?'unresolved':investigation.verdict,
    evidenceIds:receipts.filter(r=>!r.withdrawn_at).map(r=>r.id)};
  return {...investigation,steps,findings,receipts,observerAttempts,adaptiveState,currentVerdict:superseded||integrityProblems.length?'unresolved':investigation.verdict,
    verdictStatus:superseded?'historical-superseded':integrityProblems.length?'historical-evidence-unverifiable':'current-recorded',integrityProblems};
}

export async function listInvestigationsExt(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string): Promise<Record<string, unknown>[]> {
  await requireProjectMembership(db, actor.user.id, projectId);
  const rows=await db.selectFrom('investigations_ext')
    .where('project_id', '=', projectId).orderBy('created_at','desc')
    .select(['id','obligation_id','status','verdict','conclusion','budget_cents','spent_steps','requested_by','created_at','updated_at']).limit(100).execute();
  return Promise.all(rows.map(async row=>{
    if(row.verdict!=='supported'&&row.verdict!=='contradicted')return {...row,currentVerdict:row.verdict,verdictStatus:'current-recorded'};
    const detail=await getInvestigationDetail(db,actor,projectId,row.id);
    return {...row,currentVerdict:detail.currentVerdict,verdictStatus:detail.verdictStatus};
  }));
}

function allowedValue(value: unknown, choices: readonly string[]): string {
  return typeof value === 'string' && choices.includes(value) ? value : 'unknown';
}
function nonnegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Shareable derivative. User-controlled prose, IDs and nested objects are never copied. */
export function projectInvestigationShare(detail: Record<string, unknown>) {
  const rows = (key: string) => Array.isArray(detail[key]) ? detail[key] as Record<string, unknown>[] : [];
  const verdicts = ['supported', 'contradicted', 'unresolved'];
  const investigation = {
    status: allowedValue(detail.status, ['planning', 'running', 'awaiting_runner', 'complete', 'failed', 'cancelled']),
    recordedVerdict: allowedValue(detail.verdict, verdicts),
    currentVerdict: allowedValue(detail.currentVerdict, verdicts),
    validity: allowedValue(detail.verdictStatus, ['current-recorded', 'historical-superseded', 'historical-evidence-unverifiable']),
    spentSteps: nonnegativeInteger(detail.spent_steps),
    integrityIssueCount: rows('integrityProblems').length
  };
  const timeline = rows('steps').map((step, index) => ({
    label: 'Step ' + (index + 1),
    kind: allowedValue(step.kind, ['plan', 'experiment', 'evaluation', 'revision', 'stop']),
    state: allowedValue(step.state, ['done', 'pending', 'running', 'failed', 'cancelled'])
  }));
  const findings = rows('findings').map((finding, index) => ({
    label: 'Finding ' + (index + 1),
    verdict: allowedValue(finding.verdict, verdicts),
    severity: allowedValue(finding.severity, ['error', 'warning', 'info', 'critical', 'high', 'medium', 'low', 'major', 'informational']),
    superseded: finding.superseded_at !== null && finding.superseded_at !== undefined
  }));
  const receipts = rows('receipts').map((receipt, index) => ({
    label: 'Observation ' + (index + 1),
    authority: allowedValue(receipt.authority, ['primary-record', 'response', 'telemetry', 'operator']),
    completeness: allowedValue(receipt.completeness, ['full', 'partial', 'missing', 'none', 'unavailable']),
    withdrawn: receipt.withdrawn_at !== null && receipt.withdrawn_at !== undefined
  }));
  const limitation = 'This shareable summary omits private evidence and cannot establish original proof. Inspect authorized records for readback and rule details.';
  const machine = { reportVersion: 'atc-share-report-1', investigation, timeline, findings, receipts, limitation };
  const human = [
    '# After the Click · Shareable investigation summary', '',
    '- Status: ' + investigation.status, '- Recorded verdict: ' + investigation.recordedVerdict,
    '- Current verdict: ' + investigation.currentVerdict + ' (' + investigation.validity + ')',
    '- Integrity issues: ' + investigation.integrityIssueCount,
    '', '## Recorded steps', ...timeline.map(step => '- ' + step.label + ' · ' + step.kind + ' · ' + step.state),
    '', '## Findings', ...findings.map(finding => '- ' + finding.label + ' · ' + finding.verdict + (finding.superseded ? ' · superseded' : '')),
    '', '## Observation metadata', ...receipts.map(receipt => '- ' + receipt.label + ' · ' + receipt.authority + ' · ' + receipt.completeness + (receipt.withdrawn ? ' · withdrawn' : '')),
    '', limitation
  ].join('\n');
  return { machine, human };
}

export async function exportInvestigationReport(db: WorkspaceDb, actor: AuthenticatedRequest, projectId: string, investigationId: string, redacted = false): Promise<{ machine: Record<string, unknown>; human: string }> {
  const detail = await getInvestigationDetail(db, actor, projectId, investigationId);
  if (redacted) return projectInvestigationShare(detail);
  const steps = detail.steps as { seq: number; kind: string; detail: string; state: string }[];
  const findings = detail.findings as Record<string, unknown>[];
  const receipts = detail.receipts as Record<string, unknown>[];
  const machine = {
    reportVersion: 'atc-report-1',
    investigation: {
      id: detail.id, status: detail.status, verdict: detail.verdict, conclusion: detail.conclusion,
      currentVerdict:detail.currentVerdict,verdictStatus:detail.verdictStatus,integrityProblems:detail.integrityProblems,adaptiveState:detail.adaptiveState,plan: detail.plan ? JSON.parse(detail.plan as string) : null, budgetCents: detail.budget_cents, spentSteps: detail.spent_steps
    },
    timeline: steps.map(step => ({ seq: step.seq, kind: step.kind, state: step.state, detail: safeJson(step.detail) })),
    findings,receipts
  };
  const lines: string[] = [];
  lines.push('# After the Click investigation report');
  lines.push('');
  lines.push('- Investigation: `' + String(detail.id) + '`');
  lines.push('- Status: ' + String(detail.status) + (detail.verdict ? ' · Recorded verdict: **' + String(detail.verdict) + '**' : ''));
  lines.push('- Current verdict: **'+String(detail.currentVerdict??'not established')+'** ('+String(detail.verdictStatus)+')');
  for(const issue of detail.integrityProblems as string[])lines.push('- Integrity: '+issue);
  lines.push('');
  lines.push('## Plan');
  const plan = detail.plan ? JSON.parse(detail.plan as string) as InvestigationPlan : null;
  if (plan) {
    for (const section of [['Known', plan.known], ['Inferred', plan.inferred], ['Needs verification', plan.needsVerification], ['Stop conditions', plan.stopConditions]] as [string, string[]][]) {
      lines.push('### ' + section[0]);
      for (const item of section[1]) lines.push('- ' + item);
      lines.push('');
    }
  }
  lines.push('## Timeline');
  for (const [index,step] of steps.entries()) lines.push((index + 1) + '. **' + step.kind + '** (' + step.state + '): ' + JSON.stringify(safeJson(step.detail)));
  lines.push('');
  lines.push('## Findings');
  if (findings.length === 0) lines.push('_No recordable finding: the investigation resolved without a durable claim._');
  for (const finding of findings) {
    lines.push('### ' + String(finding.title) + ' (' + String(finding.severity) + ', ' + String(finding.verdict) + ')');
    if(finding.superseded_at)lines.push('- Superseded: '+String(finding.superseded_reason));
    lines.push('- Expected: ' + String(finding.expected_behavior));
    lines.push('- Observed: ' + String(finding.observed_behavior));
    lines.push('- Limitations: ' + String(finding.limitations));
    lines.push('- Suggested remediation (hypothesis, unverified): ' + String(finding.remediation));
  }
  lines.push('');
  lines.push('## Evidence receipts (durable payload digest, not an external attestation)');
  for(const receipt of receipts) {
    const r = receipt as any;
    lines.push('- '+String(r.collectorId ?? r.collector)+' · '+String(r.authority)+' / '+String(r.completeness)+' · '+String(r.payload_digest ?? r.payloadDigest)+(r.withdrawn_at ?? r.withdrawnAt ?' · WITHDRAWN':'')+' · '+String(r.recorded_at ?? r.collectedAt));
  }
  const recordedVersions = steps.filter(step=>step.kind==='evaluation').map(step=>(safeJson(step.detail) as {evaluatorVersion?:string})?.evaluatorVersion).filter(Boolean);
  lines.push('_Recorded evaluator version(s): ' + (recordedVersions.length ? [...new Set(recordedVersions)].join(', ') : 'no evaluation recorded') + '. Current evaluator: ' + EVALUATOR_VERSION + '. Evidence is limited to its recorded collector scope; this report does not establish external provenance._');
  return { machine, human: lines.join('\n') };
}

function safeJson(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return raw; }
}
