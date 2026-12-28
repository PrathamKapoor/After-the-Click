import { InputError } from './contracts.ts';
import { validatePredicate } from './obligations.ts';
import type { Predicate } from './obligations.ts';

export type ReviewedObligation = { id:string; semanticVersion:string; effect:string; predicate:'eq'|'lte'|'gte'|'exists'|'absent'|'unique'|'conditional'|'required-effect'; value:number; unit:string; evidenceRequirements:string[]; predicateSpec?:Predicate };

/** Validate explicit reviewer input. Discovery itself never asserts a runtime outcome. */
export function reviewedObligations(input:unknown): ReviewedObligation[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 32) throw new InputError('obligations','expected at most 32 obligations');
  const ids = new Set<string>();
  return input.map((raw:unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InputError('obligations','expected objects');
    const v=raw as Record<string,unknown>;
    const required=(key:string) => {
      const value=v[key];
      if (typeof value !== 'string' || !value.trim() || value.length > 128) throw new InputError('obligations',`${key} is required`);
      return value.trim();
    };
    const id=required('id'), semanticVersion=required('semanticVersion'), effect=required('effect'), unit=required('unit');
    if (ids.has(id)) throw new InputError('obligations','duplicate identity');
    ids.add(id);
    if (!['eq','lte','gte','exists','absent','unique','conditional','required-effect'].includes(String(v.predicate))) throw new InputError('obligations','unsupported predicate');
    if (['unique','conditional','required-effect'].includes(String(v.predicate)) || v.predicateSpec !== undefined) {
      validatePredicate(v.predicateSpec);
      if (v.predicateSpec.kind !== v.predicate || ('value' in v.predicateSpec && v.predicateSpec.value !== v.value)) throw new InputError('obligations.predicateSpec','predicate mismatch');
    }
    if (!Number.isSafeInteger(v.value) || (v.value as number)<0) throw new InputError('obligations','value must be a nonnegative integer');
    if (!Array.isArray(v.evidenceRequirements) || !v.evidenceRequirements.length || v.evidenceRequirements.some(x=>typeof x !== 'string' || !x.trim() || x.length>256)) throw new InputError('obligations','evidence requirements are required');
    return {id,semanticVersion,effect,predicate:v.predicate as ReviewedObligation['predicate'],value:v.value as number,unit,evidenceRequirements:v.evidenceRequirements as string[], ...(v.predicateSpec===undefined ? {} : {predicateSpec:v.predicateSpec as Predicate})};
  });
}
