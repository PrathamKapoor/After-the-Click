import { digest, InputError } from './contracts.ts';
import { compareObligations, refuted, supported, unresolved } from './evaluate.ts';
import { evaluateObligation } from './obligations.ts';
import type { Observation } from './obligations.ts';
import { importOtlp, importOtlpLimits } from './evidence-import.ts';
import type { OtlpEvidence } from './evidence-import.ts';
import type { confirmManifest } from './source-analysis.ts';

type Role = 'engineer' | 'reviewer';
export type ReviewedEvidenceClaim = {
  schemaVersion: 1; status: 'CONFIRMED'; project: string; id: string; revision: number; requiredCases: string[]; attempts: number;
  clauses: {effect: string; operator: 'eq' | 'lte' | 'gte' | 'exists' | 'absent'; value: number}[];
};
type Scope = { project: string; role: Role; sourceDigest: string; configDigest: string };
type Binding = {effect: string; node: string; spanName: string};
type BoundEvent = OtlpEvidence['spans'][number] & {
  logicalRequest: string; attempt: number | null; node: string | null; effect: string | null;
  authority: 'reported-telemetry'; durableCommit: 'unknown';
};
type BoundCase = {
  id: string; logicalRequest: string; cutoffNs: string; events: BoundEvent[];
  gaps: OtlpEvidence['gaps']; partial: boolean; rejectedSpans: number;
};
export type MappedEvidenceSet = Scope & {
  schemaVersion: 1; authority: 'reported-telemetry'; claimDigest: string; mappingDigest: string; effects: string[]; cases: BoundCase[];
};
export type TrustedCaseReadback = Scope & {
  caseId: string; logicalRequest: string; terminalAttempts: number[]; finalisedNs: string;
  reads: {effect: string; authority: 'trusted-ledger'; ref: string; count: number; observedNs: string; complete: boolean;
    records?: string[]}[];
};
type TrustedProvider = (set: MappedEvidenceSet, context: BoundCase) => TrustedCaseReadback | undefined;

const slug = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const revision = /^[a-f0-9]{64}$/;
const timestamp = /^[1-9][0-9]{0,19}$/;
const title = (value: unknown): value is string => typeof value === 'string' && slug.test(value);
const credibleTime = (value: unknown): value is string =>
  typeof value === 'string' && timestamp.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n;
const role = (value: unknown): value is Role => value === 'engineer' || value === 'reviewer';
function validClaim(claim: ReviewedEvidenceClaim) {
  if (!claim || claim.schemaVersion !== 1 || claim.status !== 'CONFIRMED' || !title(claim.project) || !title(claim.id) ||
    !Number.isSafeInteger(claim.revision) || claim.revision < 1 ||
    !Number.isSafeInteger(claim.attempts) || claim.attempts < 1 || claim.attempts > 32 ||
    !Array.isArray(claim.requiredCases) || claim.requiredCases.length < 1 || claim.requiredCases.length > 64 ||
    !claim.requiredCases.every(title) || new Set(claim.requiredCases).size !== claim.requiredCases.length ||
    !Array.isArray(claim.clauses) || claim.clauses.length < 1 || claim.clauses.length > 64 ||
    !claim.clauses.every(clause=>clause && title(clause.effect) && ['eq','lte','gte','exists','absent'].includes(clause.operator) &&
      Number.isSafeInteger(clause.value) && clause.value >= 0) ||
    new Set(claim.clauses.map(clause=>clause.effect)).size !== claim.clauses.length) {
    throw new InputError('claim','expected a reviewed claim with declared cases and effects');
  }
  return digest({project:claim.project,id:claim.id,revision:claim.revision,cases:claim.requiredCases,
    attempts:claim.attempts,clauses:claim.clauses.map(({effect,operator,value})=>[effect,operator,value])});
}
function record(input: unknown, field: string) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError(field,'expected object');
  return input as Record<string,unknown>;
}
const sameScope = (left: Scope, right: Scope) =>
  left.project === right.project && left.role === right.role && left.sourceDigest === right.sourceDigest && left.configDigest === right.configDigest;

/** A server supplies the confirmed static manifest and authenticated role. Imported cases supply reported observations only. */
export function bindRuntimeEvidence(input: {
  project: string; configDigest: string; role: Role; manifest: ReturnType<typeof confirmManifest>;
  claim: ReviewedEvidenceClaim; mapping: unknown; cases: unknown;
}): MappedEvidenceSet {
  const claimDigest = validClaim(input.claim);
  const sourceDigest = input.manifest?.sourceDigest;
  const scope = {project:input.project,configDigest:input.configDigest,role:input.role,sourceDigest};
  const mapping = record(input.mapping,'mapping');
  if (!title(input.project) || !role(input.role) || input.claim.project !== input.project ||
    input.manifest?.status !== 'CONFIRMED' || input.manifest.schemaVersion !== 1 ||
    typeof sourceDigest !== 'string' || !revision.test(sourceDigest) ||
    typeof input.configDigest !== 'string' || !revision.test(input.configDigest) ||
    mapping.schemaVersion !== 1 || !sameScope(mapping as Scope, scope)) {
    throw new InputError('mapping','scope differs from the confirmed source, configuration, claim or role');
  }
  const expectedEffects = input.claim.clauses.map(clause=>clause.effect);
  if (!Array.isArray(mapping.effects) || mapping.effects.length !== expectedEffects.length) {
    throw new InputError('mapping','one reviewed binding is required for each effect');
  }
  const nodes = new Set(input.manifest.nodes.filter(node=>node.kind==='effect').map(node=>node.id));
  const labels = new Map<string,string>();
  const bindings = new Map<string,Binding>();
  const seen = new Set<string>();
  for (const row of mapping.effects) {
    const {effect,node,spanName} = record(row,'mapping effect');
    if (typeof effect !== 'string' || !expectedEffects.includes(effect) || seen.has(effect) ||
      typeof node !== 'string' || !nodes.has(node) ||
      typeof spanName !== 'string' || spanName.length === 0 || spanName.length > 256 || labels.has(spanName)) {
      throw new InputError('mapping','incompatible effect binding');
    }
    const alias = 'effect-' + (bindings.size+1);
    labels.set(spanName,alias);
    bindings.set(alias,{effect,node,spanName});
    seen.add(effect);
  }
  if (!Array.isArray(input.cases) || input.cases.length > input.claim.requiredCases.length) {
    throw new InputError('cases','expected a bounded case list');
  }
  const used = new Set<string>();
  const logicalIds = new Set<string>();
  let totalSpans = 0;
  const cases = input.cases.map(value=>{
    const {id,logicalRequest,cutoffNs,trace,attemptBySpan} = record(value,'case');
    if (typeof id !== 'string' || !input.claim.requiredCases.includes(id) || used.has(id) ||
      !title(logicalRequest) || logicalIds.has(logicalRequest) || !credibleTime(cutoffNs)) {
      throw new InputError('case','case, logical request or cutoff is incompatible');
    }
    used.add(id);
    logicalIds.add(logicalRequest);
    const importResult = importOtlp(trace,{aliases:labels});
    totalSpans += importResult.spans.length;
    if (totalSpans > importOtlpLimits.spans) throw new InputError('cases','total span limit exceeded',413);
    const found = new Set(importResult.spans.map(event=>event.id));
    const attempts = new Map<string,number>();
    if (attemptBySpan !== undefined) {
      for (const [ref,attempt] of Object.entries(record(attemptBySpan,'attempts'))) {
        if (!found.has(ref) || typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 1 || attempt > input.claim.attempts) {
          throw new InputError('attempts','attempt attribution is incompatible');
        }
        attempts.set(ref,attempt);
      }
    }
    const cutoff = BigInt(cutoffNs);
    const visible = importResult.spans.filter(event=>event.startedNs === null || BigInt(event.startedNs) <= cutoff);
    const visibleIds = new Set(visible.map(event=>event.id));
    let partial = importResult.partial || visible.length !== importResult.spans.length;
    const events = visible.map((event): BoundEvent=>{
      const binding = event.mapped ? bindings.get(event.label) : undefined;
      const futureEnd = event.endedNs !== null && BigInt(event.endedNs) > cutoff;
      const hiddenParent = event.parent !== null && !visibleIds.has(event.parent);
      const links = event.links.filter(link=>link.span === null || visibleIds.has(link.span));
      partial ||= futureEnd || hiddenParent || links.length !== event.links.length;
      return {...event,...(futureEnd ? {endedNs:null,elapsedNs:null,status:'UNSET',completion:'partial'} as const : {}),
        ...(hiddenParent ? {parent:null,parentState:'missing'} as const : {}),links,logicalRequest,attempt:attempts.get(event.id) ?? null,
        node:binding?.node ?? null,effect:binding?.effect ?? null,authority:'reported-telemetry',durableCommit:'unknown'};
    });
    return {id,logicalRequest,cutoffNs,events,gaps:importResult.gaps.filter(gap=>visibleIds.has(gap.span)),partial,rejectedSpans:importResult.rejectedSpans};
  });
  return {...scope,schemaVersion:1,authority:'reported-telemetry',claimDigest,
    mappingDigest:digest({scope,bindings:[...bindings.values()].sort((a,b)=>a.effect.localeCompare(b.effect))}),
    effects:expectedEffects,cases};
}

/**
 * Only a caller-owned readback adapter can establish a durable record. Uploaded JSON never becomes a provider.
 * One counterexample is sufficient for refutation. Every declared case must have decisive readback for support.
 */
export function compareRuntimeEvidence(baseline: MappedEvidenceSet, candidate: MappedEvidenceSet,
  claim: ReviewedEvidenceClaim, provider?: TrustedProvider) {
  const claimDigest = validClaim(claim);
  const effects = claim.clauses.map(clause=>clause.effect);
  if (baseline.schemaVersion !== 1 || candidate.schemaVersion !== 1 || baseline.project !== claim.project ||
    candidate.project !== claim.project || !role(baseline.role) || candidate.role !== baseline.role ||
    baseline.claimDigest !== claimDigest || candidate.claimDigest !== claimDigest ||
    baseline.effects.length !== effects.length || candidate.effects.length !== effects.length ||
    effects.some(effect=>!baseline.effects.includes(effect) || !candidate.effects.includes(effect))) {
    throw new InputError('comparison','incompatible comparison scope, role or reviewed claim');
  }
  function evaluateSide(set: MappedEvidenceSet) {
    type ReadResult = {result: ReturnType<typeof evaluateObligation>; references: string[]};
    const decisive = new Map<string,Map<string,ReadResult>>();
    for (const context of set.cases) {
      let observed: TrustedCaseReadback | undefined;
      try { observed = provider?.(set,context); } catch { /* A failed provider cannot establish facts. */ }
      if (!observed || !sameScope(observed,set) || observed.caseId !== context.id || observed.logicalRequest !== context.logicalRequest ||
        !Array.isArray(observed.terminalAttempts) || observed.terminalAttempts.length !== claim.attempts ||
        !Array.from({length:claim.attempts},(_,i)=>i+1).every(attempt=>observed?.terminalAttempts.includes(attempt)) ||
        !credibleTime(observed.finalisedNs) || BigInt(observed.finalisedNs) > BigInt(context.cutoffNs) ||
        !Array.isArray(observed.reads) || observed.reads.length > 128) continue;
      const finalised = BigInt(observed.finalisedNs);
      const cutoff = BigInt(context.cutoffNs);
      const eligible = observed.reads.filter(read=>read && read.authority==='trusted-ledger' &&
        title(read.ref) && credibleTime(read.observedNs) && BigInt(read.observedNs)>=finalised && BigInt(read.observedNs)<=cutoff);
      const byEffect = new Map<string,ReadResult>();
      for (const clause of claim.clauses) {
        const rows = eligible.filter(read=>read.effect===clause.effect);
        if (rows.some(read=>!Number.isSafeInteger(read.count) || read.count < 0 || typeof read.complete !== 'boolean' ||
          (read.records !== undefined && (!Array.isArray(read.records) || read.records.length !== read.count ||
            !read.records.every(title) || new Set(read.records).size !== read.records.length)))) continue;
        const scope = {application:set.project, run:context.id, revision:set.sourceDigest, effect:clause.effect,
          request:context.logicalRequest, owner:set.role, collector:'trusted-ledger'};
        const observations: Observation[] = rows.map(read=>({...scope, count:read.count, observedAt:BigInt(read.observedNs),
          kind:read.records === undefined ? 'aggregate' : 'records', records:read.records?.map(id=>({id})),
          complete:read.complete, terminal:true}));
        const result = evaluateObligation({kind:clause.operator,value:clause.value}, {...scope,boundary:finalised,cutoff},observations);
        if (result.status!==unresolved) byEffect.set(clause.effect,{result,references:[...new Set(rows.map(row=>row.ref))].sort()});
      }
      decisive.set(context.id,byEffect);
    }
    const clauses = claim.clauses.map(clause=>{
      const evidence = claim.requiredCases.flatMap(caseId=>{
        const value = decisive.get(caseId)?.get(clause.effect);
        return value ? [{caseId,...value}] : [];
      });
      const witnesses = evidence.filter(row=>row.result.status===refuted)
        .map(({caseId,result,references})=>({caseId,records:result.witnesses,references}));
      const status = witnesses.length ? refuted : evidence.length===claim.requiredCases.length ? supported : unresolved;
      return {...clause,status,tested:evidence.length,required:claim.requiredCases.length,witnesses};
    });
    const status = clauses.some(clause=>clause.status===refuted) ? refuted :
      clauses.every(clause=>clause.status===supported) ? supported : unresolved;
    return {status,clauses};
  }
  const left = evaluateSide(baseline);
  const right = evaluateSide(candidate);
  const comparison = compareObligations(left.clauses.map(c => ({id:c.effect,version:claimDigest,status:c.status})),
    right.clauses.map(c => ({id:c.effect,version:claimDigest,status:c.status})));
  return {baseline:left,candidate:right,...comparison,claimDigest};
}
