import { InputError } from './input-error.ts';

export type Predicate = { kind:'eq'|'lte'|'gte'; value:number } | { kind:'exists'|'absent' } |
  { kind:'unique'; businessIdentifier:string } |
  { kind:'conditional'|'required-effect'; condition:string; then:Predicate };
export type EvidenceScope = { application:string; run:string; revision:string; effect:string; request:string; owner:string; collector:string };
export type EvidenceRecord = { id:string; identifiers?:Record<string,string> };
type EvidenceTime = number | bigint;
export type Observation = EvidenceScope & { kind:'aggregate'|'records'|'telemetry'|'derived'; count:number;
  records?:EvidenceRecord[]; complete:boolean; terminal:boolean; observedAt:EvidenceTime };
export type EvidenceContext = EvidenceScope & { boundary:EvidenceTime; cutoff:EvidenceTime; boundaryKind?:'current'|'terminal' };
export type ConditionEvidence = Record<string,'established'|'not-established'|'unknown'>;
type CountKind = 'eq'|'lte'|'gte'|'exists'|'absent';
type Status = 'Supported in tested cases'|'Refuted'|'Unresolved';
export type Applicability = 'applicable'|'not-applicable'|'applicability-unresolved';
export type ObservationExclusion = {
  index:number;
  code:'invalid-observation'|'scope-mismatch'|'non-authoritative-kind'|'invalid-count'|'invalid-completeness'|
    'invalid-terminal'|'invalid-time'|'before-boundary'|'after-cutoff'|'invalid-records';
  field:string;
  message:string;
  effect:string;
  /** The request can continue evaluating other effects. */
  mayContinue:boolean;
  /** The affected effect must remain unresolved because the row was malformed. */
  affectsCompleteness:boolean;
  fields?:(keyof EvidenceScope)[];
};
type EvidenceJudgment = { status:Status; reason:string; witnesses:string[]; lowerBound?:number; upperBound?:number };
type ObligationEvaluation = EvidenceJudgment & { applicability:Applicability; excludedObservations:ObservationExclusion[] };

const scopeFields = ['application','run','revision','effect','request','owner','collector'] as const;

function evaluateBounds(kind:CountKind, value:number, lowerBound:number, upperBound?:number):Status {
  if (kind === 'exists') return evaluateBounds('gte', 1, lowerBound, upperBound);
  if (kind === 'absent') return evaluateBounds('lte', 0, lowerBound, upperBound);
  const hasMinimum = kind !== 'lte';
  const hasMaximum = kind !== 'gte';
  if ((hasMaximum && lowerBound > value) || (hasMinimum && upperBound !== undefined && upperBound < value)) return 'Refuted';
  if ((!hasMinimum || lowerBound >= value) && (!hasMaximum || (upperBound !== undefined && upperBound <= value))) return 'Supported in tested cases';
  return 'Unresolved';
}

/** Shared count semantics. A partial observation is a lower bound, never proof of absence. */
export function evaluateCount(kind:CountKind, value:number, count:number, complete:boolean) {
  if (!['eq','lte','gte','exists','absent'].includes(kind) || !Number.isSafeInteger(value) || value<0 ||
    !Number.isSafeInteger(count) || count<0 || typeof complete!=='boolean') throw new InputError('evidence','invalid count or predicate');
  return evaluateBounds(kind, value, count, complete ? count : undefined);
}

function isEvidenceTime(value:unknown):value is EvidenceTime {
  return typeof value === 'bigint' || (typeof value === 'number' && Number.isFinite(value));
}

function recordIds(observation:Observation) {
  if (!Array.isArray(observation.records) || observation.records.length !== observation.count) return undefined;
  const ids=new Set<string>();
  for (const record of observation.records) {
    if (typeof record?.id !== 'string' || !record.id.trim() || ids.has(record.id)) return undefined;
    ids.add(record.id);
  }
  return ids;
}

function evaluateUniqueness(businessIdentifier:string, records:EvidenceRecord[], complete:boolean):EvidenceJudgment {
  const identities=new Map<string,string>();
  const recordIds=new Set<string>();
  for (const record of records) {
    recordIds.add(record.id);
    if (!record.identifiers || !Object.hasOwn(record.identifiers,businessIdentifier)) continue;
    const value=record.identifiers[businessIdentifier];
    if (typeof value !== 'string' || !value.trim()) continue;
    if (identities.has(record.id) && identities.get(record.id) !== value) {
      return {status:'Unresolved',reason:'Conflicting record identity',witnesses:[]};
    }
    identities.set(record.id,value);
  }

  const byBusinessIdentifier=new Map<string,string[]>();
  for (const [id,value] of identities) {
    const matches=byBusinessIdentifier.get(value) ?? [];
    matches.push(id);
    byBusinessIdentifier.set(value,matches);
  }
  const duplicates=[...byBusinessIdentifier.values()].filter(matches=>matches.length>1).flat().sort();
  if (duplicates.length) return {status:'Refuted',reason:'Duplicate business identifier',witnesses:duplicates};
  if (identities.size !== recordIds.size) return {status:'Unresolved',reason:'Business identifier missing',witnesses:[]};
  if (!complete) return {status:'Unresolved',reason:'Complete record evidence required',witnesses:[]};
  return {status:'Supported in tested cases',reason:'Complete distinct records',witnesses:[...recordIds].sort()};
}

/** Evidence must be independently authenticated by the caller; this validates its declared scope. */
export function evaluateObligation(predicate:Predicate, context:EvidenceContext, observations:Observation[], conditions:ConditionEvidence = {}):ObligationEvaluation {
  validatePredicate(predicate);
  if (!context || scopeFields.some(field=>typeof context[field]!=='string'||!context[field].trim()) ||
    !isEvidenceTime(context.boundary) || !isEvidenceTime(context.cutoff) || typeof context.boundary !== typeof context.cutoff ||
    context.boundary>context.cutoff || !Array.isArray(observations) ||
    (context.boundaryKind !== undefined && context.boundaryKind !== 'current' && context.boundaryKind !== 'terminal'))
    throw new InputError('evidence','invalid expected scope or observation boundary');
  while (predicate.kind==='conditional'||predicate.kind==='required-effect') {
    const condition=conditions && Object.hasOwn(conditions,predicate.condition) ? conditions[predicate.condition] : undefined;
    if (condition==='not-established') return {status:'Unresolved',applicability:'not-applicable',
      reason:'Trigger not applicable',witnesses:[],excludedObservations:[]};
    if (condition!=='established') return {status:'Unresolved',applicability:'applicability-unresolved',
      reason:'Trigger not established',witnesses:[],excludedObservations:[]};
    predicate=predicate.then;
  }
  const excludedObservations:ObservationExclusion[]=[];
  const applicability='applicable';
  const valid=observations.flatMap((observation,index)=>{
    const exclude=(code:ObservationExclusion['code'],field:string,message:string,affectsCompleteness:boolean,
      fields?:ObservationExclusion['fields'])=>{
      excludedObservations.push({index,code,field,message,effect:context.effect,mayContinue:true,affectsCompleteness,
        ...(fields ? {fields} : {})});
      return [];
    };
    if (!observation || typeof observation!=='object' || Array.isArray(observation))
      return exclude('invalid-observation','observation','Expected an observation object',true);
    if (!scopeFields.every(field=>observation[field]===context[field])) {
      const mismatches=scopeFields.filter(field=>observation[field]!==context[field]);
      return exclude('scope-mismatch',mismatches.length===1 ? mismatches[0] : 'scope',
        'Observation scope does not match the obligation',false,mismatches);
    }
    if (observation.kind==='telemetry' || observation.kind==='derived')
      return exclude('non-authoritative-kind','kind','Evidence kind is not authoritative',false);
    if (observation.kind!=='records' && observation.kind!=='aggregate')
      return exclude('invalid-observation','kind','Unknown observation kind',true);
    if (!isEvidenceTime(observation.observedAt) || typeof observation.observedAt!==typeof context.boundary)
      return exclude('invalid-time','observedAt','Expected a timestamp in the boundary time format',true);
    if (observation.observedAt<context.boundary)
      return exclude('before-boundary','observedAt','Observation precedes the required boundary',false);
    if (observation.observedAt>context.cutoff)
      return exclude('after-cutoff','observedAt','Observation is after the cutoff',false);
    if (!Number.isSafeInteger(observation.count) || observation.count<0)
      return exclude('invalid-count','count','Expected a nonnegative safe integer',true);
    if (typeof observation.complete!=='boolean')
      return exclude('invalid-completeness','complete','Expected a boolean completeness flag',true);
    if (typeof observation.terminal!=='boolean')
      return exclude('invalid-terminal','terminal','Expected a boolean terminal flag',true);
    const ids=observation.kind==='records' ? recordIds(observation) : undefined;
    if (observation.kind==='records' && !ids)
      return exclude('invalid-records','records','Expected distinct nonempty record IDs matching the count',true);
    return [{count:observation.count, ids, records:ids ? observation.records! : [],
      complete:observation.complete && (observation.terminal || context.boundaryKind==='current')}];
  });
  if (excludedObservations.some(exclusion=>exclusion.affectsCompleteness))
    return {status:'Unresolved',reason:'Malformed authoritative observation',witnesses:[],applicability,excludedObservations};
  if (!valid.length) return {status:'Unresolved',reason:'No valid authoritative evidence',witnesses:[],applicability,excludedObservations};

  const records=valid.flatMap(read=>read.records);
  const witnesses=[...new Set(records.map(record=>record.id))].sort();
  const lowerBound=valid.reduce((bound,read)=>Math.max(bound,read.count),witnesses.length);
  const complete=valid.filter(read=>read.complete);
  const upperBound=complete[0]?.count;
  const completeRecords=complete.find(read=>read.ids)?.ids;
  if ((upperBound!==undefined && (lowerBound>upperBound || complete.some(read=>read.count!==upperBound))) ||
    (completeRecords && witnesses.some(id=>!completeRecords.has(id)))) {
    return {status:'Unresolved',reason:'Conflicting observations',witnesses:[],applicability,excludedObservations};
  }

  if (predicate.kind==='unique') return {...evaluateUniqueness(predicate.businessIdentifier,records,completeRecords!==undefined),
    applicability,excludedObservations};
  const status=evaluateBounds(predicate.kind,'value' in predicate ? predicate.value : 0,lowerBound,upperBound);
  return {status,reason:upperBound===undefined?'Partial authoritative evidence':'Complete authoritative evidence',
    lowerBound,upperBound,witnesses,applicability,excludedObservations};
}

export function validatePredicate(predicate:unknown, depth=0): asserts predicate is Predicate {
  if (!predicate || typeof predicate!=='object' || Array.isArray(predicate) || depth>4) throw new InputError('predicate','invalid predicate');
  const p=predicate as Record<string,unknown>;
  if (p.kind==='eq'||p.kind==='lte'||p.kind==='gte') {
    if (!Number.isSafeInteger(p.value) || (p.value as number)<0) throw new InputError('predicate.value','expected nonnegative integer');
  } else if (p.kind==='unique') {
    if (typeof p.businessIdentifier!=='string'||!p.businessIdentifier.trim()) throw new InputError('predicate.businessIdentifier','required');
  } else if (p.kind==='conditional'||p.kind==='required-effect') {
    if (typeof p.condition!=='string'||!p.condition.trim()) throw new InputError('predicate.condition','required');
    validatePredicate(p.then,depth+1);
  } else if (p.kind!=='exists' && p.kind!=='absent') throw new InputError('predicate.kind','unsupported predicate');
}
