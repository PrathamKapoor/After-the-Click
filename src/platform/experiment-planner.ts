/** Build 36 · pure, constrained experiment recommendation. This module does not
 * execute a manifest, obtain consent, collect evidence, or issue a verdict.
 * Capabilities must be supplied by the trusted binding/collector registry, not
 * inferred from source text, LLM output, or user-provided labels. */
import type { ObligationKind } from './obligations.ts';

export const EXPERIMENT_SCENARIOS = [
  'normal-success', 'sequential-retry', 'double-click', 'request-timeout', 'response-loss', 'precommit-failure',
  'concurrent-retries', 'delayed-processing', 'partial-failure', 'worker-restart',
  'repeated-webhook', 'database-rollback'
] as const;
export type ExperimentScenario = typeof EXPERIMENT_SCENARIOS[number];
export const EVIDENCE_KINDS = ['durable-records','response','retry-pair','terminal','job-records','delivery','before-after','fault-observation','restart-checkpoint','dispatch-overlap'] as const;
export type PlannerEvidenceKind = typeof EVIDENCE_KINDS[number];
export type ExperimentBudget = { steps:number; costCents:number; timeoutMs:number };
export type ExactExperimentScope = { effectId:string; operation:string; revisionDigest:string };
export type ExperimentCapability = ExactExperimentScope & {
  id:string;
  scenario:ExperimentScenario;
  collectorIds:readonly string[];
  evidenceKinds:readonly PlannerEvidenceKind[];
  estimated:ExperimentBudget;
  permission:'approved'|'needs-approval'|'forbidden';
};
export interface PlannerInput {
  scope:ExactExperimentScope;
  obligationKind:ObligationKind;
  capabilities:readonly ExperimentCapability[];
  remaining:ExperimentBudget;
  desiredScenarios?: readonly ExperimentScenario[];
  /** Caller supplies evidence assessed by the verification layer, not the app. */
  alreadyObserved?:readonly PlannerEvidenceKind[];
  missingEvidence?:readonly PlannerEvidenceKind[];
  /** Follow up from independent collectors, not merely repeat a disputed one. */
  conflictingCollectorIds?:readonly string[];
  attemptedCapabilityIds?:readonly string[];
}
export type ExperimentRecommendation = {
  capabilityId:string;
  scenario:ExperimentScenario;
  scope:ExactExperimentScope;
  collectorIds:readonly string[];
  requiredEvidence:readonly PlannerEvidenceKind[];
  estimated:ExperimentBudget;
  /** Transparent planning heuristic, not measured probability or a verdict. */
  estimatedInformationGain:number;
  hypothesis:string;
};
export type CapabilityExclusion = { capabilityId:string; reason:'invalid-capability'|'ambiguous-id'|'scope-mismatch'|'scenario-not-requested'|'permission-forbidden'|'previously-attempted'|'insufficient-evidence-capability'|'collector-not-independent'|'budget-exhausted' };
export type PlannerDecision =
  | {status:'selected'; recommendation:ExperimentRecommendation; exclusions:CapabilityExclusion[]}
  | {status:'approval-required'; proposed:ExperimentRecommendation; reason:string; exclusions:CapabilityExclusion[]}
  | {status:'abstained'; reason:string; exclusions:CapabilityExclusion[]};

const BASE_EVIDENCE:Record<ObligationKind,readonly PlannerEvidenceKind[]> = {
  at_most_once:['durable-records','terminal'],
  exactly_once:['durable-records','terminal'],
  idempotent_retry:['durable-records','retry-pair','terminal'],
  duplicate_resource:['durable-records','terminal'],
  duplicate_job:['job-records','terminal'],
  durable_state:['durable-records','before-after','terminal'],
  unsafe_retry_guidance:['durable-records','retry-pair','terminal']
};
const FAULT_EVIDENCE:Record<ExperimentScenario,readonly PlannerEvidenceKind[]> = {
  'normal-success':['response'],
  'sequential-retry':['retry-pair'],
  'double-click':['retry-pair','dispatch-overlap'],
  'request-timeout':['retry-pair','fault-observation'],
  'response-loss':['retry-pair','fault-observation'],
  'precommit-failure':['fault-observation'],
  'concurrent-retries':['retry-pair','dispatch-overlap'],
  'delayed-processing':['fault-observation'],
  'partial-failure':['fault-observation'],
  'worker-restart':['restart-checkpoint','fault-observation'],
  'repeated-webhook':['retry-pair'],
  'database-rollback':['fault-observation']
};
const PREFERENCE:Record<ObligationKind,readonly ExperimentScenario[]> = {
  at_most_once:['response-loss','concurrent-retries','double-click','request-timeout','repeated-webhook','sequential-retry'],
  exactly_once:['response-loss','precommit-failure','database-rollback','worker-restart','partial-failure','sequential-retry'],
  idempotent_retry:['response-loss','request-timeout','concurrent-retries','double-click','precommit-failure','sequential-retry'],
  duplicate_resource:['concurrent-retries','response-loss','double-click','repeated-webhook','request-timeout','sequential-retry'],
  duplicate_job:['repeated-webhook','response-loss','worker-restart','concurrent-retries','double-click','sequential-retry'],
  durable_state:['database-rollback','worker-restart','partial-failure','delayed-processing','response-loss','sequential-retry'],
  unsafe_retry_guidance:['response-loss','request-timeout','precommit-failure','partial-failure','delayed-processing','sequential-retry']
};
const HYPOTHESIS:Record<ExperimentScenario,string> = {
  'normal-success':'A successful operation should establish its reviewed durable effect.',
  'sequential-retry':'Two sequential attempts carrying the same identity may duplicate effects or return inconsistent outcomes.',
  'double-click':'A repeated user action may create an unintended second effect.',
  'request-timeout':'A timeout may hide a committed operation and make retry guidance unsafe.',
  'response-loss':'A commit may succeed before the response is lost; repeating the same operation must preserve its reviewed obligation.',
  'precommit-failure':'Failure before a commit must not be confused with a durable operation.',
  'concurrent-retries':'Overlapping attempts may race past deduplication or alter durable state.',
  'delayed-processing':'A pending operation may be displayed as complete or leave durable effects missing.',
  'partial-failure':'One dependency may fail while other effects persist.',
  'worker-restart':'Restart may lose or duplicate an acknowledged effect.',
  'repeated-webhook':'Repeated downstream event delivery may trigger duplicate effects.',
  'database-rollback':'A rolled-back operation may still report a successful result.'
};
const budgetKeys = ['steps','costCents','timeoutMs'] as const;
const validString = (s:unknown): s is string => typeof s === 'string' && !!s.trim() && s.trim() === s && s.length <= 1024;
const scopeValid = (s:ExactExperimentScope) => !!s && validString(s.effectId) && validString(s.operation) && typeof s.revisionDigest === 'string' && /^[0-9a-f]{64}$/.test(s.revisionDigest);
const budgetValid = (b:ExperimentBudget, nonZero:boolean) => !!b && budgetKeys.every(key => Number.isSafeInteger(b[key]) && b[key] >= (nonZero && key !== 'costCents' ? 1 : 0));
const stringList = (x:unknown): x is readonly string[] => Array.isArray(x) && Array.from(x).every(validString);
const enumList = <T extends string>(x:unknown, allowed:readonly T[]): x is readonly T[] => Array.isArray(x) && Array.from(x).every(value=>allowed.includes(value));
const sameScope = (a:ExactExperimentScope,b:ExactExperimentScope) => a.effectId===b.effectId && a.operation===b.operation && a.revisionDigest===b.revisionDigest;
const validCapability = (c:ExperimentCapability) => !!c && validString(c.id) && scopeValid(c) && EXPERIMENT_SCENARIOS.includes(c.scenario) && stringList(c.collectorIds) && c.collectorIds.length > 0 && enumList(c.evidenceKinds,EVIDENCE_KINDS) && budgetValid(c.estimated,true) && ['approved','needs-approval','forbidden'].includes(c.permission);

/** Select only within the exact binding and remaining approved budget. A
 * scenario requiring new permissions produces a proposal, never an executable
 * selection. A different requested scenario is never silently substituted. */
export function recommendExperiment(input:PlannerInput):PlannerDecision {
  const exclusions:CapabilityExclusion[] = [];
  if (!input || !scopeValid(input.scope) || !Object.hasOwn(BASE_EVIDENCE,input.obligationKind) || !Array.isArray(input.capabilities) || !budgetValid(input.remaining,false) ||
      (input.desiredScenarios !== undefined && !enumList(input.desiredScenarios,EXPERIMENT_SCENARIOS)) ||
      (input.alreadyObserved !== undefined && !enumList(input.alreadyObserved,EVIDENCE_KINDS)) ||
      (input.missingEvidence !== undefined && !enumList(input.missingEvidence,EVIDENCE_KINDS)) ||
      (input.conflictingCollectorIds !== undefined && !stringList(input.conflictingCollectorIds)) ||
      (input.attemptedCapabilityIds !== undefined && !stringList(input.attemptedCapabilityIds))) {
    return {status:'abstained',reason:'Invalid scope, obligation, capability registry or budget; review before execution.',exclusions};
  }
  const capabilities: readonly ExperimentCapability[] = input.capabilities;
  const idCounts = new Map<string,number>();
  for (const c of capabilities) if (c && validString(c.id)) idCounts.set(c.id,(idCounts.get(c.id)??0)+1);
  const eligible:{ recommendation:ExperimentRecommendation; permission:ExperimentCapability['permission'] }[]=[];
  const missing = new Set(input.missingEvidence ?? []);
  const observed = new Set(input.alreadyObserved ?? []);
  const disputed = new Set(input.conflictingCollectorIds ?? []);
  const tried = new Set(input.attemptedCapabilityIds ?? []);
  for (const c of capabilities) {
    const omit = (reason:CapabilityExclusion['reason']) => exclusions.push({capabilityId:c && validString(c.id) ? c.id : '(invalid)',reason});
    if (!validCapability(c)) {omit('invalid-capability');continue;}
    if (idCounts.get(c.id)! > 1) {omit('ambiguous-id');continue;}
    if (!sameScope(input.scope,c)) {omit('scope-mismatch');continue;}
    if (input.desiredScenarios && !input.desiredScenarios.includes(c.scenario)) {omit('scenario-not-requested');continue;}
    if (c.permission === 'forbidden') {omit('permission-forbidden');continue;}
    if (tried.has(c.id)) {omit('previously-attempted');continue;}
    const requiredEvidence = [...new Set([...BASE_EVIDENCE[input.obligationKind],...FAULT_EVIDENCE[c.scenario],...missing])].sort();
    const available = new Set(c.evidenceKinds);
    if (requiredEvidence.some(kind=>!available.has(kind))) {omit('insufficient-evidence-capability');continue;}
    if (disputed.size && c.collectorIds.some(id=>disputed.has(id))) {omit('collector-not-independent');continue;}
    if (budgetKeys.some(key=>c.estimated[key]>input.remaining[key])) {omit('budget-exhausted');continue;}
    const rank=PREFERENCE[input.obligationKind].indexOf(c.scenario);
    const scenarioGain=rank<0?1:Math.max(1,6-rank);
    const evidenceGain=requiredEvidence.reduce((score,kind)=>score+(missing.has(kind)?4:observed.has(kind)?0:2),0);
    const estimatedInformationGain = scenarioGain+evidenceGain+(disputed.size?4:0);
    eligible.push({permission:c.permission,recommendation:{capabilityId:c.id,scenario:c.scenario, scope:{...input.scope},collectorIds:[...new Set(c.collectorIds)].sort(),requiredEvidence,estimated:{...c.estimated},estimatedInformationGain,hypothesis:HYPOTHESIS[c.scenario]}});
  }
  // Prefer information per estimated resource unit, not simply the highest
  // raw gain. Cost in cents and time seconds are normalized heuristic units.
  const efficiency = (r:ExperimentRecommendation) => r.estimatedInformationGain/(1+r.estimated.steps+r.estimated.costCents/100+r.estimated.timeoutMs/1000);
  const ordered=eligible.sort((a,b)=>efficiency(b.recommendation)-efficiency(a.recommendation)||b.recommendation.estimatedInformationGain-a.recommendation.estimatedInformationGain||(a.recommendation.capabilityId<b.recommendation.capabilityId?-1:a.recommendation.capabilityId>b.recommendation.capabilityId?1:0));
  // The caller must not execute a pending recommendation. Selection only from
  // already approved descriptors even if an expansion would score higher.
  const approved=ordered.find(c=>c.permission==='approved');
  if(approved)return {status:'selected',recommendation:approved.recommendation,exclusions};
  const pending=ordered.find(c=>c.permission==='needs-approval');
  if(pending)return {status:'approval-required',reason:'The exact scenario and collector scope require human authorization before execution.',proposed:pending.recommendation,exclusions};
  return {status:'abstained',reason:'No authorized capability satisfies the requested scenario, evidence, scope and remaining budget; no experiment executed.',exclusions};
}
