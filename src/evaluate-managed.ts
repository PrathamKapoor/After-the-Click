import type { Claim, Manifest } from './contracts.ts';
import type { RecordRef, RunEvidence } from './fixture.ts';
import { InputError } from './input-error.ts';
import { evaluateObligation } from './obligations.ts';
import type { Applicability, Observation } from './obligations.ts';
export const supported = 'Supported in tested cases';
export const refuted = 'Refuted';
export const unresolved = 'Unresolved';

function terminalBoundary(run: RunEvidence) {
  // A bound trace is a single ordered history, not a bag of terminal assertions.
  // Reject events with reused identities, broken provenance or extra attempts.
  if (!Array.isArray(run.trace) || !run.trace.length) return undefined;
  const identities = new Set<string>();
  const terminal: RunEvidence["trace"] = [];
  for (const [index,event] of run.trace.entries()) {
    if (!event || typeof event.id !== 'string' || !event.id.trim() || identities.has(event.id) ||
      event.sequence !== index+1 || event.parent !== (index ? run.trace[index-1].id : null) ||
      event.run !== run.id || event.logical !== run.id || event.workflow !== run.workflow ||
      event.revision !== run.revision || event.configDigest !== run.configDigest || event.schemaVersion !== 1 ||
      ![1,2].includes(event.attempt) || event.attemptId !== run.id+':'+event.attempt ||
      !Number.isFinite(event.at) || !Number.isFinite(event.observedAt) ||
      event.at > event.observedAt || event.observedAt > run.cutoff) return undefined;
    identities.add(event.id);
    if (event.operation === 'Attempt committed' || event.operation === 'Attempt stopped before writes')
      terminal.push(event);
  }
  if (terminal.length !== 2 || ![1,2].every(attempt=>terminal.some(event=>event.attempt===attempt))) return undefined;
  const first = terminal.find(event=>event.attempt===1)!;
  const second = terminal.find(event=>event.attempt===2)!;
  const commitsFirst = run.schedule === 'saved' || run.schedule === 'late_save';
  if (first.operation !== (commitsFirst ? 'Attempt committed' : 'Attempt stopped before writes') ||
    second.operation !== 'Attempt committed' ||
    (first.sequence < second.sequence) !== (run.schedule === 'saved' || run.schedule === 'closed')) return undefined;
  // A retry scenario is meaningful only when the first attempt timed out
  // (response lost / 504). Substituting a success for the required timeout
  // invalidates the scenario: a successful first attempt needs no retry.
  const attempt1Success = run.trace.some(event => event.attempt === 1 && event.component === 'portal' &&
    typeof event.operation === 'string' && event.operation.includes('Request processed'));
  if (attempt1Success) return undefined;
  return { at: Math.max(first.observedAt,second.observedAt), terminal };
}

type ManagedDiagnostic = {effect:string;index?:number;code:string;field:string;message:string;mayContinue:true;
  affectsCompleteness:boolean;schedule:RunEvidence['schedule'];repetition:RunEvidence['repetition']};

function recordTraceMatches(run: RunEvidence, effect: string, records: Map<string, RecordRef>, terminal: RunEvidence['trace']) {
  const [create, reuse] = run.workflow !== 'library-reservation' ? ['Committed', 'Reused durable record'] :
    effect === 'reservation' ? ['Inventory held and reservation stored', 'Reservation reused'] :
      ['Pickup notice queued', 'Queued notice reused'];
  const created = new Set<string>();
  for (const event of run.trace) {
    if (event.component !== effect && !records.has(event.record!)) continue;
    const record = records.get(event.record!);
    const end = terminal.find(item => item.attempt === event.attempt)!;
    if (event.component !== effect || !record || end.operation !== 'Attempt committed' ||
      end.sequence <= event.sequence || end.observedAt < event.observedAt) return false;
    if (event.operation === create && event.attempt === record.attempt && !created.has(record.id)) {
      created.add(record.id);
    } else if (event.operation !== reuse || !created.has(record.id)) {
      return false;
    }
  }
  return created.size === records.size;
}

function evaluateRun(run: RunEvidence, clause: Claim['clauses'][number], boundary: NonNullable<ReturnType<typeof terminalBoundary>>,
  idOccurrences: ReadonlyMap<string, number>, diagnostics: ManagedDiagnostic[]) {
  const {effect, operator, value} = clause;
  const report=(code:string,field:string,message:string,affectsCompleteness:boolean,index?:number)=>{
    diagnostics.push({effect,code,field,message,affectsCompleteness,index,mayContinue:true,
      schedule:run.schedule,repetition:run.repetition});
  };
  if (!run.readEffects.includes(effect)) {
    report('missing-effect-readback','readEffects','No managed readback is available for this effect.',true);
    return undefined;
  }
  // The managed collector binds owner and request before reading this run's scoped ledger.
  const scope = {application:run.workflow, run:run.id, revision:run.revision, effect,
    request:run.id, owner:run.id, collector:'sqlite-ledger'};
  const effectRecords = run.records.filter(record => record.effect === effect);
  if (effectRecords.some(record=>![1,2].includes(record.attempt))) {
    report('invalid-records','records','Managed records require a valid attempt identity.',true);
    return undefined;
  }
  const records = new Map(effectRecords.map(record => [record.id, record]));
  if (effectRecords.some(({ id }) => typeof id !== 'string' || !id || id.trim() !== id || idOccurrences.get(id) !== 1)) {
    report('invalid-records','records','Managed record IDs must be nonempty and unique across the run ledger.',true);
    return undefined;
  }
  if (!recordTraceMatches(run, effect, records, boundary.terminal)) {
    report('record-trace-mismatch','trace','Managed record identity, effect and creating attempt must match the bound trace.',true);
    return undefined;
  }
  if (!run.counts || !Object.hasOwn(run.counts, effect) || run.counts[effect] !== records.size) {
    report('invalid-count','counts','The managed count summary does not match the effect record set.',true);
    return undefined;
  }
  const observations: Observation[] = [];
  let malformed=false;
  for (const [index,read] of run.ledgerReads.entries()) {
    if (read.effect !== effect) continue;
    if (read.authority !== scope.collector || read.revision !== run.revision || read.configDigest !== run.configDigest) {
      report('scope-mismatch','scope','The managed read does not match collector authority, revision or configuration.',false,index);
      continue;
    }
    if (Number.isFinite(read.observedAt) && (read.observedAt < boundary.at || read.observedAt > run.cutoff)) {
      report(read.observedAt<boundary.at?'before-boundary':'after-cutoff','observedAt','The read is outside the terminal evidence window.',false,index);
      continue;
    }
    // Historic reads did not list IDs per observation. Their full effect record list is their only witness.
    const ids = read.recordIds === undefined ? [...records.keys()] : read.recordIds;
    const invalidCount=!Number.isSafeInteger(read.count) || read.count < 0;
    const invalidRecords=!Array.isArray(ids) || ids.length !== read.count || new Set(ids).size !== ids.length ||
      (read.complete && ids.length !== records.size) ||
      !Array.from(ids).every(id => records.has(id));
    const invalidField=invalidCount?'count':typeof read.complete!=='boolean'?'complete':
      !Number.isFinite(read.observedAt)?'observedAt':invalidRecords?'records':undefined;
    if (invalidField) {
      const code={count:'invalid-count',complete:'invalid-completeness',observedAt:'invalid-time',records:'invalid-records'}[invalidField];
      report(code,invalidField,'A managed observation contains an invalid '+invalidField+' field.',true,index);
      malformed=true;
      continue;
    }
    observations.push({...scope, kind:'records', records:ids.map(id=>({id})), count:read.count,
      observedAt:read.observedAt, terminal:run.terminal, complete:read.complete});
  }
  if (malformed) return undefined;
  return evaluateObligation({kind:operator, value}, {...scope, boundary:boundary.at, cutoff:run.cutoff}, observations);
}

export function evaluateManaged(claim: Pick<Claim, 'workflow' | 'requiredSchedules' | 'clauses'>,
  manifest: Pick<Manifest, 'workflow' | 'revision' | 'configDigest' | 'fixtures' | 'build'>,
  runs: RunEvidence[], repeats: number, expectedInput: string) {
  const required = claim.requiredSchedules.length * repeats;
  if (!Number.isSafeInteger(repeats) || repeats < 1 || !Number.isSafeInteger(required) ||
    new Set(claim.requiredSchedules).size !== claim.requiredSchedules.length ||
    !claim.requiredSchedules.length || !claim.requiredSchedules.every(schedule=>manifest.fixtures.includes(schedule))) {
    throw new InputError('coverage','invalid declared schedule or repetition matrix');
  }
  const evidenceDiagnostics:ManagedDiagnostic[]=[];
  const runIds = new Map<string,number>();
  const coordinates = new Map<string,number>();
  const coordinate = (run: RunEvidence) => run.schedule+':'+run.repetition;
  for (const run of runs) {
    if (!run || typeof run !== 'object') continue;
    runIds.set(run.id,(runIds.get(run.id)??0)+1);
    const key = coordinate(run);
    coordinates.set(key,(coordinates.get(key)??0)+1);
  }
  let malformedCoverage=false;
  const ordered: {run: RunEvidence; boundary: NonNullable<ReturnType<typeof terminalBoundary>>;
    idOccurrences: ReadonlyMap<string, number>}[]=[];
  for (const run of runs) {
    const reject=(code:string,field:string,message:string)=>{
      malformedCoverage=true;
      for (const clause of claim.clauses) evidenceDiagnostics.push({effect:clause.effect,code,field,message,
        mayContinue:true,affectsCompleteness:true,schedule:run?.schedule,repetition:run?.repetition});
    };
    if (!run || typeof run !== 'object' || typeof run.id !== 'string' || !run.id.trim() ||
      run.id.trim()!==run.id || run.id.length>256) {
      reject('invalid-run-id','id','Managed run identity is missing or invalid.'); continue;
    }
    // Reject every copy of an ambiguous identity or coordinate, regardless of array order.
    if (runIds.get(run.id)! > 1) {
      reject('duplicate-run-id','id','A run identity occurs more than once in this comparison.'); continue;
    }
    if (!claim.requiredSchedules.includes(run.schedule) || !Number.isSafeInteger(run.repetition) ||
      run.repetition! < 1 || run.repetition! > repeats) {
      reject('invalid-coordinate','repetition','Run is outside the declared schedule and repetition matrix.'); continue;
    }
    if (coordinates.get(coordinate(run))! > 1) {
      reject('duplicate-coordinate','repetition','More than one run claims this schedule and repetition.'); continue;
    }
    if (run.workflow !== claim.workflow || run.workflow !== manifest.workflow ||
      run.revision !== manifest.revision || run.configDigest !== manifest.configDigest ||
      run.inputKey !== expectedInput) {
      reject('scope-mismatch','scope','Run does not match declared workflow, revision, configuration or managed input identity.'); continue;
    }
    if (run.terminal !== true || !Number.isFinite(run.cutoff) ||
      !Array.isArray(run.records) || Array.from(run.records).some(record=>!record || typeof record!=='object') ||
      !Array.isArray(run.readEffects) ||
      !Array.isArray(run.ledgerReads) || Array.from(run.ledgerReads).some(read=>!read || typeof read!=='object')) {
      reject('invalid-run-evidence','terminal','Terminal state or managed evidence is missing or invalid.'); continue;
    }
    const boundary=terminalBoundary(run);
    if (boundary === undefined) {
      reject('invalid-terminal-trace','trace','The run requires one correctly bound terminal event per attempt.'); continue;
    }
    const idOccurrences = new Map<string, number>();
    for (const { id } of run.records) idOccurrences.set(id, (idOccurrences.get(id) ?? 0) + 1);
    ordered.push({run,boundary,idOccurrences});
  }
  // Canonical ordering makes coverage and witness lists independent of caller ordering.
  ordered.sort((a,b)=>claim.requiredSchedules.indexOf(a.run.schedule)-claim.requiredSchedules.indexOf(b.run.schedule) ||
    a.run.repetition!-b.run.repetition!);
  const clauses = claim.clauses.map(clause => {
    const valid = ordered.flatMap(({run, boundary, idOccurrences}) => {
      const result = evaluateRun(run, clause, boundary, idOccurrences, evidenceDiagnostics);
      return !result || result.status === unresolved ? [] : [{run, result}];
    });
    const failures = valid.filter(({result}) => result.status === refuted);
    const complete = !malformedCoverage && valid.length === required;
    return { ...clause, status: failures.length ? refuted : complete ? supported : unresolved, applicability:'applicable' as const,
      coverage:{applicable:required,notApplicable:0,applicabilityUnresolved:0,decisive:valid.length},
      tested: valid.length, required, witnesses: failures.map(({run}) => run.id),
      recordWitnesses: failures.map(({run,result})=>({runId:run.id,records:[...result.witnesses].sort()})),
      evidence: failures.length ? 'Contradicted' : complete ? 'Verified' : 'Uncertain' };
  });
  const status = clauses.length === 0 ? unresolved
    : clauses.some(c => c.status === refuted) ? refuted
    : clauses.every(c => c.status === supported) ? supported
    : unresolved;
  return { build: manifest.build, revision: manifest.revision, configDigest: manifest.configDigest, status,
    applicability:'applicable' as const, clauses, runs,evidenceDiagnostics };
}
export function classify(baseline: string, candidate: string) {
  if (baseline === unresolved || candidate === unresolved) return 'Unresolved comparison';
  if (baseline === supported) return candidate === refuted ? 'Regression' : 'No alert';
  return candidate === refuted ? 'Existing defect' : 'Possible fix in tested cases';
}

export type ObligationResult = { id: string; version: string | number; status: string;
  applicability?: Applicability; applicableCases?: readonly string[] };
/** Compare reviewed identities independently; semantic version mismatches are not equivalent. */
export function compareObligations(baseline: ObligationResult[], candidate: ObligationResult[]) {
  const ids = [...new Set([...baseline.map(x => x.id), ...candidate.map(x => x.id)])].sort();
  const transitions = ids.map(id => {
    const left = baseline.filter(x => x.id === id), right = candidate.filter(x => x.id === id);
    let transition: string;
    if (left.length > 1 || right.length > 1) transition = 'Incomparable';
    else if (!left.length) transition = 'Added obligation';
    else if (!right.length) transition = 'Removed obligation';
    else if (left[0].version !== right[0].version) transition = 'Incomparable';
    else {
      const [before] = left, [after] = right;
      const a = before.status, b = after.status;
      const beforeApplies=before.applicability ?? 'applicable';
      const afterApplies=after.applicability ?? 'applicable';
      if (beforeApplies === 'applicability-unresolved' || afterApplies === 'applicability-unresolved')
        transition = 'Applicability unresolved';
      else if (beforeApplies === 'not-applicable' && afterApplies === 'not-applicable')
        transition = 'Persisting non-applicability';
      else if (beforeApplies === 'not-applicable') transition = 'Newly applicable';
      else if (afterApplies === 'not-applicable') transition = 'No longer applicable';
      else if (before.applicableCases && after.applicableCases &&
        before.applicableCases.join('\n') !== after.applicableCases.join('\n')) transition = 'Applicability changed across cases';
      else if (a === supported && b === refuted) transition = 'Newly contradicted';
      else if (a === refuted && b === refuted) transition = 'Existing contradiction';
      else if (a === refuted && b === supported) transition = 'Possible fix in tested cases';
      else if (a === supported && b === supported) transition = 'Unchanged supported';
      else if (a === unresolved && b === supported) transition = 'Newly supported';
      else if (a === unresolved && b === refuted) transition = 'Newly available evidence';
      else if ((a === supported || a === refuted) && b === unresolved) transition = 'Lost evidence';
      else if (a === unresolved && b === unresolved) transition = 'Persisting uncertainty';
      else transition = 'Incomparable';
    }
    return { id, baseline: left[0], candidate: right[0], transition };
  });
  const kinds = transitions.map(t => t.transition);
  const finding = kinds.includes('Newly contradicted') ? 'Regression' :
    kinds.some(k => ['Incomparable','Added obligation','Removed obligation','Lost evidence','Persisting uncertainty','Newly available evidence',
      'Applicability unresolved','Newly applicable','No longer applicable','Applicability changed across cases'].includes(k)) ? 'Unresolved comparison' :
    kinds.includes('Existing contradiction') ? 'Existing defect' :
    kinds.includes('Possible fix in tested cases') ? 'Possible fix in tested cases' :
    kinds.length === 0 || kinds.every(k => k === 'Persisting non-applicability') ? 'Unresolved comparison' : 'No alert';
  return { finding, transitions };
}
