import { InputError } from './contracts.ts';
import { evaluateExternalComparison, validateExternalComparisonInput } from './external-comparisons.ts';
import type { ReviewedExternalObligations, TrustedExternalReadback } from './external-comparisons.ts';
import { evaluateObligation } from './obligations.ts';
import type { ConditionEvidence, EvidenceContext, Observation, Predicate } from './obligations.ts';
import { validateEnvelope } from './evaluator-schema.ts';
const trustedFlag = '--trusted-readback';
type Binding = Pick<TrustedExternalReadback, 'revision' | 'sourceDigest' | 'configDigest' |
  'scenario' | 'repetition' | 'logicalRequest' | 'cutoffNs'>;

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InputError(field, 'expected an object');
  }
  return value as Record<string, unknown>;
}

function bindingKey(binding: Binding) {
  return JSON.stringify([
    binding.revision, binding.sourceDigest, binding.configDigest, binding.scenario,
    binding.repetition, binding.logicalRequest, binding.cutoffNs
  ]);
}

function evidenceTime(value: unknown) {
  return typeof value === 'string' && value.trim() === value && /^-?(0|[1-9][0-9]*)$/.test(value) ? BigInt(value) : value;
}

function run(input: unknown, trusted: boolean) {
  const data = object(input, 'input');
  const { operation } = data;
  if (data.schemaVersion !== undefined && data.schemaVersion !== 1 && data.schemaVersion !== 2) throw new InputError('schemaVersion', 'expected 1 or 2');
  const envelope = { schemaVersion: data.schemaVersion ?? 1, operation };
  if (operation === 'imported-comparison') {
    return { ...envelope, authority: 'unverified import', result: evaluateExternalComparison(data.comparison, 'engineer') };
  }
  if (operation !== 'obligation' && operation !== 'reviewed-comparison') {
    throw new InputError('operation', 'expected obligation, reviewed-comparison or imported-comparison');
  }
  if (!trusted) throw new InputError('authority', 'operator must supply ' + trustedFlag);
  const authority = 'operator-supplied readback';

  if (operation === 'reviewed-comparison') {
    if (!Array.isArray(data.readbacks)) throw new InputError('readbacks', 'expected an array');
    const readbacks = new Map<string, TrustedExternalReadback>();
    const used = new Set<string>();
    for (const value of data.readbacks) {
      const readback = object(value, 'readback') as TrustedExternalReadback;
      const key = bindingKey(readback);
      if (readbacks.has(key)) throw new InputError('readbacks', 'ambiguous case binding');
      readbacks.set(key, readback);
    }
    const reviewed = object(data.reviewed, 'reviewed') as ReviewedExternalObligations;
    const result = evaluateExternalComparison(data.comparison, 'engineer', (side, item) => {
      const key = bindingKey({ ...side, ...item });
      used.add(key);
      return readbacks.get(key);
    }, reviewed);
    if (result.comparisonDisposition==='evaluated') {
      [...readbacks].forEach(([key,readback],readbackIndex)=>{
        if (used.has(key)) return;
        const field='readbacks['+readbackIndex+']';
        const diagnostic={field,code:'unmatched-readback',message:'Readback does not match any reviewed release and case.',
          mayContinue:true,affectsCompleteness:false};
        if (!readback.reads.length) result.evidenceDiagnostics.push(diagnostic);
        for (const [index,read] of readback.reads.entries()) {
          result.evidenceDiagnostics.push({...diagnostic,field:field+'.reads['+index+']',index,effect:read.effect});
        }
      });
    }
    return { ...envelope, authority, result };
  }

  const expected = object(data.context, 'context');
  const context = { ...expected, boundary: evidenceTime(expected.boundary), cutoff: evidenceTime(expected.cutoff) };
  if (!Array.isArray(data.observations)) throw new InputError('observations', 'expected an array');
  const observations = data.observations.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const observation = value as Record<string, unknown>;
    return { ...observation, observedAt: evidenceTime(observation.observedAt) };
  });
  const conditions = data.conditions === undefined ? undefined : object(data.conditions, 'conditions') as ConditionEvidence;
  const result = evaluateObligation(data.predicate as Predicate, context as EvidenceContext, observations as Observation[], conditions);
  return { ...envelope, authority, result };
}

export type EvaluatorOperation = 'obligation' | 'reviewed-comparison' | 'imported-comparison';
export type EvaluatorInput =
  | {schemaVersion?:1|2; operation:'obligation'; predicate:Predicate; context:EvidenceContext; observations:Observation[]; conditions?:ConditionEvidence}
  | {schemaVersion?:1|2; operation:'reviewed-comparison'; comparison:unknown; reviewed:ReviewedExternalObligations; readbacks:TrustedExternalReadback[]}
  | {schemaVersion?:1|2; operation:'imported-comparison'; comparison:unknown};
export type EvaluatorOutput = ReturnType<typeof run>;
export function validateInput(input: unknown): { valid:true; schemaVersion:1|2; operation:string } {
  const data = validateEnvelope(input);
  if (data.operation === 'reviewed-comparison') {
    const keys = new Set<string>();
    for (const readback of data.readbacks as TrustedExternalReadback[]) {
      const key = bindingKey(readback);
      if (keys.has(key)) throw new InputError('readbacks', 'ambiguous case binding');
      keys.add(key);
    }
  }
  if (data.operation !== 'obligation') validateExternalComparisonInput(data.comparison, data.operation === 'reviewed-comparison' ? data.reviewed as ReviewedExternalObligations : undefined);
  return {valid:true, schemaVersion:(data.schemaVersion ?? 1) as 1|2, operation:data.operation as string};
}
export function evaluateInput(input: unknown, options: {trustedReadback?:boolean} = {}): EvaluatorOutput {
  validateEnvelope(input);
  return run(input, options.trustedReadback === true);
}
