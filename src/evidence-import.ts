import { InputError } from './contracts.ts';

export const importOtlpLimits = { bytes: 1024 * 1024, resourceGroups: 128, scopeGroups: 256, spans: 1000, links: 4096 } as const;
const maxUnixNs = 18_446_744_073_709_551_615n;
const safeAlias = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/;
const kinds = ['UNSPECIFIED','INTERNAL','SERVER','CLIENT','PRODUCER','CONSUMER'] as const;
const statuses = ['UNSET','OK','ERROR'] as const;
type ParentState = 'linked' | 'root' | 'missing' | 'cycle';
type GapReason = 'missing-parent' | 'cyclic-parent' | 'missing-start' | 'missing-end' | 'clock-order' | 'telemetry-truncated' | 'missing-link-target';
export type OtlpSpan = {
  id: string; trace: string; parent: string | null; parentState: ParentState; label: string; mapped: boolean;
  startedNs: string | null; endedNs: string | null; elapsedNs: string | null;
  kind: typeof kinds[number]; status: typeof statuses[number]; completion: 'span-ended' | 'partial';
  links: { trace: string | null; span: string | null }[];
};
export type OtlpEvidence = {
  schemaVersion: 1; authority: 'reported-telemetry'; durability: 'unknown'; partial: boolean;
  spans: OtlpSpan[]; gaps: {span: string; reason: GapReason}[]; rejectedSpans: number;
};

function object(value: unknown, field: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError('trace',field + ': expected object');
  return value as Record<string,unknown>;
}
function list(value: unknown, field: string, limit: number, optional = false) {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) throw new InputError('trace',field + ': expected list');
  if (value.length > limit) throw new InputError('trace',field + ' limit exceeded',413);
  return value as unknown[];
}
function hex(value: unknown, size: number, field: string) {
  if (typeof value !== 'string' || value.length !== size || !/^[a-f0-9]+$/i.test(value) || /^0+$/.test(value)) {
    throw new InputError('trace','invalid ' + field);
  }
  return value.toLowerCase();
}
function timeNs(value: unknown): bigint | null {
  if (value === undefined || value === '' || value === 0 || value === '0') return null;
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value)) throw new InputError('trace','invalid timestamp');
  const n = BigInt(value);
  if (n > maxUnixNs) throw new InputError('trace','invalid timestamp');
  return n;
}
function enumValue<T extends string>(value: unknown, expected: readonly T[], prefix: string): T {
  if (typeof value === 'number' && Number.isInteger(value)) return expected[value] ?? expected[0];
  const unprefixed = typeof value === 'string' && value.startsWith(prefix) ? value.slice(prefix.length) : value;
  return expected.find(item=>item===unprefixed) ?? expected[0];
}
function count(value: unknown) {
  if (typeof value === 'string' && /^[0-9]{1,10}$/.test(value)) value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff ? value : 0;
}

/** Normalize a local OTLP JSON export without exposing raw span names, IDs or attributes. */
export function importOtlp(value: unknown, options: { aliases?: ReadonlyMap<string,string> } = {}): OtlpEvidence {
  if (typeof value === 'string') {
    if (value.length > importOtlpLimits.bytes || Buffer.byteLength(value) > importOtlpLimits.bytes) throw new InputError('trace','JSON byte limit exceeded',413);
    try { value = JSON.parse(value); } catch { throw new InputError('trace','invalid JSON'); }
  }
  const root = object(value,'export');
  const traces = new Map<string,string>();
  type Parsed = { key: string; parent: string | null; span: OtlpSpan; links: string[] };
  const parsed = new Map<string,Parsed>();
  const gaps: OtlpEvidence['gaps'] = [];
  const gap = (span: OtlpSpan, reason: GapReason) => gaps.push({span:span.id,reason});
  let scopes = 0;
  let linked = 0;
  for (const group of list(root.resourceSpans,'resource groups',importOtlpLimits.resourceGroups)) {
    const resource = object(group,'resource group');
    for (const scopeGroup of list(resource.scopeSpans,'scope groups',importOtlpLimits.scopeGroups,true)) {
      if (++scopes > importOtlpLimits.scopeGroups) throw new InputError('trace','scope group limit exceeded',413);
      for (const row of list(object(scopeGroup,'scope group').spans,'span',importOtlpLimits.spans,true)) {
        if (parsed.size >= importOtlpLimits.spans) throw new InputError('trace','span limit exceeded',413);
        const record = object(row,'span');
        const rawTrace = hex(record.traceId,32,'trace identifier');
        const rawSpan = hex(record.spanId,16,'span identifier');
        const key = rawTrace + rawSpan;
        if (parsed.has(key)) throw new InputError('trace','duplicate span identifier');
        const parent = record.parentSpanId === undefined || record.parentSpanId === '' ? null :
          rawTrace + hex(record.parentSpanId,16,'parent identifier');
        const started = timeNs(record.startTimeUnixNano);
        const ended = timeNs(record.endTimeUnixNano);
        const duration = started !== null && ended !== null && ended >= started ? ended-started : null;
        const trace = traces.get(rawTrace) ?? 'trace-' + (traces.size+1);
        traces.set(rawTrace,trace);
        const id = 'span-' + (parsed.size+1);
        const alias = typeof record.name === 'string' && record.name.length <= 256 ? options.aliases?.get(record.name) : undefined;
        const mapped = typeof alias === 'string' && safeAlias.test(alias);
        const span: OtlpSpan = {
          id, trace, parent: null, parentState: parent ? 'missing' : 'root', label: mapped ? alias : id, mapped,
          startedNs: started?.toString() ?? null, endedNs: ended?.toString() ?? null, elapsedNs: duration?.toString() ?? null,
          status: enumValue(record.status === undefined ? undefined : object(record.status,'status').code,statuses,'STATUS_CODE_'),
          kind: enumValue(record.kind,kinds,'SPAN_KIND_'), completion: duration === null ? 'partial' : 'span-ended', links:[]
        };
        if (started === null) gap(span,'missing-start');
        if (ended === null) gap(span,'missing-end');
        if (started !== null && ended !== null && duration === null) gap(span,'clock-order');
        if (count(record.droppedAttributesCount) || count(record.droppedEventsCount) || count(record.droppedLinksCount)) gap(span,'telemetry-truncated');
        const links = list(record.links,'link',32,true).map(link => {
          if (++linked > importOtlpLimits.links) throw new InputError('trace','link limit exceeded',413);
          const target = object(link,'link');
          return hex(target.traceId,32,'link trace identifier') + hex(target.spanId,16,'link span identifier');
        });
        parsed.set(key,{key,parent,span,links});
      }
    }
  }
  if (!parsed.size) throw new InputError('trace','no spans in export');
  const known = new Set<string>();
  const cyclic = new Set<string>();
  for (const item of parsed.values()) {
    const chain = new Map<string,number>();
    let current: Parsed | undefined = item;
    while (current && !known.has(current.key) && !chain.has(current.key)) {
      chain.set(current.key,chain.size);
      current = current.parent ? parsed.get(current.parent) : undefined;
    }
    const loop = current && chain.get(current.key);
    for (const [key,index] of chain) {
      if (loop !== undefined && index >= loop) cyclic.add(key);
      known.add(key);
    }
  }
  for (const {key,parent,span,links} of parsed.values()) {
    const owner = parent ? parsed.get(parent)?.span : undefined;
    if (cyclic.has(key)) {
      span.parentState = 'cycle';
      gap(span,'cyclic-parent');
    } else if (owner) {
      span.parentState = 'linked';
      span.parent = owner.id;
    } else if (parent) gap(span,'missing-parent');
    for (const link of links) {
      const target = parsed.get(link)?.span;
      span.links.push({trace:target?.trace ?? null,span:target?.id ?? null});
      if (!target && !gaps.some(item=>item.span===span.id && item.reason==='missing-link-target')) gap(span,'missing-link-target');
    }
  }
  const rejectedSpans = root.partialSuccess === undefined ? 0 : count(object(root.partialSuccess,'partial success').rejectedSpans);
  return {
    schemaVersion:1, authority:'reported-telemetry', durability:'unknown', partial:gaps.length > 0 || rejectedSpans > 0,
    spans:[...parsed.values()].map(item=>item.span), gaps, rejectedSpans
  };
}
