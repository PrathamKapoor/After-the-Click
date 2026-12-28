import { InputError, digest, manifests } from './contracts.ts';
import type { Trace } from './fixture.ts';

function object(input: unknown, field: string): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError(field, 'expected an object');
  return input as Record<string, unknown>;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => [k,canonical(v)]));
  return value;
}
const equal = (a: unknown, b: unknown) => digest([canonical(a)]) === digest([canonical(b)]);
export function validatePair(input: unknown) {
  if (!Array.isArray(input) || input.length !== 2) throw new InputError('manifests', 'expected two bundled manifests');
  const pair = input.map((value,i) => {
    const path = 'manifests[' + i + ']';
    const candidate = object(value, path);
    if (candidate.schemaVersion !== 1) throw new InputError(path + '.schemaVersion', 'unsupported version');
    const expected = manifests.find(m => m.build === candidate.build);
    if (!expected) throw new InputError(path + '.build', 'unknown bundled build ID');
    const effects = candidate.effects;
    if (!Array.isArray(effects) || effects.length !== expected.effects.length) throw new InputError(path + '.effects', 'incompatible effect mapping');
    effects.forEach((effect,j) => {
      const field = path + '.effects[' + j + ']';
      const row = object(effect, field);
      if (row.id !== expected.effects[j].id) throw new InputError(field + '.id', 'invalid or duplicate effect ID');
      if (!equal(row, expected.effects[j])) throw new InputError(field, 'effect definition differs from bundled revision');
    });
    if (!Array.isArray(candidate.components) || candidate.components.length !== expected.components.length) {
      throw new InputError(path + '.components','incompatible component mapping');
    }
    const ids = new Set<string>();
    candidate.components.forEach((component,j) => {
      const field = path + '.components[' + j + ']';
      const row = object(component,field);
      const id = row.id;
      if (typeof id !== 'string' || !expected.components.some(c => c.id === id) || ids.has(id)) {
        throw new InputError(field + '.id','unknown or duplicate component ID');
      }
      ids.add(id);
      if (object(row.source,field + '.source').revision !== candidate.revision) {
        throw new InputError(field + '.source.revision','mixed source revisions');
      }
    });
    if (!Array.isArray(candidate.edges)) throw new InputError(path + '.edges','expected directed edges');
    candidate.edges.forEach((edge,j) => {
      const field = path + '.edges[' + j + ']';
      const row = object(edge,field);
      for (const end of ['from','to']) if (!ids.has(String(row[end]))) throw new InputError(field + '.' + end,'dangling component');
    });
    for (const [key, value] of Object.entries(expected)) {
      if (!equal(candidate[key], value)) throw new InputError(path + '.' + key, 'differs from bundled revision');
    }
    return expected;
  });
  if (pair[0].workflow !== pair[1].workflow) throw new InputError('manifests[1].workflow', 'incompatible effect mapping');
  return pair;
}
export function span(source: string, text: string) {
  const start = source.indexOf(text);
  if (!text || start < 0 || source.indexOf(text,start+1) >= 0) throw new InputError('span', 'missing or ambiguous text');
  return { start, end: start + text.length, text };
}
export function acceptEvents(input: unknown, live = false) {
  if (!Array.isArray(input) || input.length > 1000) throw new InputError('events', 'expected at most 1000 events');
  const accepted = new Map<string, Trace>();
  let previous: Trace | undefined;
  input.forEach((value,i) => {
    const field = 'events[' + i + ']';
    const row = object(value,field);
    if (row.schemaVersion !== 1) throw new InputError(field + '.schemaVersion','unsupported version');
    for (const key of ['id','component','operation','run','workflow','revision','configDigest','logical','attemptId']) {
      if (typeof row[key] !== 'string' || !row[key] || String(row[key]).length > 256) throw new InputError(field + '.' + key, 'invalid text field');
    }
    const id = String(row.id);
    const prior = accepted.get(id);
    if (prior) {
      if (live && equal(prior,row)) return;
      throw new InputError(field + '.id', live ? 'conflict' : 'duplicate');
    }
    if (!Number.isInteger(row.sequence) || Number(row.sequence) <= (previous?.sequence ?? 0)) throw new InputError(field + '.sequence','must increase');
    if (row.parent !== null) {
      const parent = typeof row.parent === 'string' && accepted.get(row.parent);
      if (!parent) throw new InputError(field + '.parent','missing causal parent');
      for (const key of ['run','workflow','revision','configDigest','logical'] as const) {
        if (row[key] !== parent[key]) throw new InputError(field + '.' + key,'causal attribution changed');
      }
    }
    if (row.attempt !== 1 && row.attempt !== 2) throw new InputError(field + '.attempt','invalid attempt');
    if (!Number.isFinite(row.at) || !Number.isFinite(row.observedAt) || Number(row.at) > Number(row.observedAt)) throw new InputError(field + '.observedAt','invalid observation time');
    previous = row as unknown as Trace;
    accepted.set(id, previous);
  });
  return [...accepted.values()];
}
