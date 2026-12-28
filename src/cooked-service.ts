// @ts-expect-error JavaScript integrity module has no declaration file.
import { verifyCookedSource } from '../scripts/cooked-integrity.mjs';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { DatabaseSync } from 'node:sqlite';
import { digest, InputError } from './contracts.ts';
import { authoritativeExternalCaseMatches, evaluateExternalComparison } from './external-comparisons.ts';
import type { ReviewedExternalObligations, TrustedExternalReadback } from './external-comparisons.ts';
import { cookedCheckIds } from './cooked-investigation-planner.ts';
import type { CookedCheckId, InvestigationCheckResult, InvestigationOutcome } from './cooked-investigation-planner.ts';
import { reviewedObligations } from './guidance-review.ts';
import type { ReviewedObligation } from './guidance-review.ts';
import type { Predicate } from './obligations.ts';

const revisions = ['authentic-9016008','seeded-mutant'] as const;
const authenticDigest = '9d925610ab73951a222bf438f48e033576cc9b06082bee67d03ada29ac761dda';
const text = 'If your pickup request times out, retry once on the same device with the same request ID. You’ll have exactly one pickup ticket and only one meal-pass credit on hold.';
const clause = (effect:string, phrase:string, unit:string) => ({effect,unit,operator:'eq' as const,value:1,text:phrase,
  start:text.indexOf(phrase),end:text.indexOf(phrase)+phrase.length});
export const cookedClaim = {schemaVersion:1,id:'cooked-guidance',revision:1,text,audience:'student',trigger:'timeout',
  retryCount:1,retryWindowMs:60000,boundary:'terminal',confirmed:true,
  requiredCases:[{scenario:'saved',repetition:1}],
  clauses:[clause('ticket','exactly one pickup ticket','tickets'),clause('held','only one meal-pass credit on hold','credits')]};

type Side = {revision:string;sourceDigest:string;configDigest:string;adapter:string;cases:{scenario:string;repetition:number;logicalRequest:string;cutoffNs:string;payloadDigest:string;attempts:number}[]};
type NativeFaultProof = {firstStatus:number;firstError:string;retryStatus:number;beforeObservedNs:string;failureObservedNs:string;
  beforePayloadDigest:string;failurePayloadDigest:string;beforeTickets:number;failureTickets:number;beforeReceipt:boolean;failureReceipt:boolean};
type CookedReadback=TrustedExternalReadback & {native503?:NativeFaultProof};
type RunnerOutput = {input:{schemaVersion:number;project:string;action:string;policy:string;claim?:unknown;baseline:Side;candidate:Side};
  readbacks:[string,CookedReadback][];report:{runs:unknown[];integrity?:{inventoryDigest:string;dependencyDigest?:string;node:string;scope:string}}};
const retryScenario = 'saved-response-lost';
const nativeScenario = 'native-503-prewrite';
export type CookedScenario = typeof retryScenario | typeof nativeScenario;
export function isCookedScenario(value:unknown):value is CookedScenario {
  return value===retryScenario || value===nativeScenario;
}
export type ReviewedCookedBinding = {
  id:string; project:'cooked'; decision:'confirm'; revision:string; scenario:CookedScenario;
  interpretation:string; reviewer:string; obligations:ReviewedObligation[];
  candidate:{id:string;text:string;revision:string;source:{file:string;startLine:number;startColumn:number;
    endLine:number;endColumn:number;digest:string}};
};
type Review = {id:string; baseline:string; candidate:string; sourceDigest:string; reviewer:string;
  reviewedAt:number; materialDigest:string; binding?:ReviewedCookedBinding};
type RunState = {id:string; reviewId:string; status:'incomplete'; reason?:string} |
  {id:string; reviewId:string; status:'complete'; review:Review; evidence:RunnerOutput;
    mode:'available'|'missing'; finishedAt:number; sourceRunId?:string; evidenceRevision?:number; elapsedMs?:number};
type CompleteRun = Extract<RunState,{status:'complete'}>;
type InvestigableRun = CompleteRun & {review:Review & {binding:ReviewedCookedBinding}};
type Recommendation = {audience:'End user'|'Support'|'Developer';text:string;evidence:string[];assumptions:string[]};
type RunnerOptions = {signal:AbortSignal;onProgress:(event:{phase:string})=>void;scenario:CookedScenario};
type Options = {clock?:()=>number;runner?:(options:RunnerOptions)=>Promise<RunnerOutput>;snapshot?:string;skipSourceCheck?:boolean;
  validateBinding?:(owner:string,binding:ReviewedCookedBinding)=>boolean};
const ttl = 86400000;
const collector = 'cooked-sqlite-v1';
const sourceText = 'Pickup service unavailable. Please try again.';
const sourceFile = 'src/app/api/pickup/route.ts';
const stableId = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const sourceClaim = {status:'Unverified for this run',trigger:'Unexpected pickup service failure (HTTP 503)',
  observed:false,reason:'The local harness withheld a real HTTP 200 and injected a caller-visible 504. The source 503 branch was not observed.'};
const permitted = (role:string) => {
  if (role !== 'engineer' && role !== 'reviewer') throw new InputError('role','reviewer access required',403);
};
function snapshotDigest(snapshot:string) {
  if (!existsSync(snapshot)) throw new InputError('snapshot','Cooked source is missing. Run scripts/cooked-prepare.mjs and configure COOKED_SOURCE_DIR.',503);
  try { verifyCookedSource(snapshot); } catch { throw new InputError('snapshot','Cooked source inventory or configuration differs from the pinned local snapshot',409); }
  const path=resolve(snapshot,'src/lib/pickup-store.ts');
  if (!existsSync(path)) throw new InputError('snapshot','the operator has not installed the pinned Cooked snapshot',503);
  const value=createHash('sha256').update(readFileSync(path)).digest('hex');
  if (value!==authenticDigest) throw new InputError('snapshot','the Cooked source does not match the pinned pickup-store revision',409);
  return value;
}

function predicateFor(obligation:ReviewedObligation):Predicate {
  if (obligation.predicateSpec) return obligation.predicateSpec;
  const kind = obligation.predicate;
  if (kind==='eq' || kind==='lte' || kind==='gte') return {kind,value:obligation.value};
  if (kind==='exists' || kind==='absent') return {kind};
  throw new InputError('obligation','a typed predicate specification is required');
}

function predicateLabel(predicate:Predicate,unit:string):string {
  if ('value' in predicate) {
    const labels = {eq:'Exactly',lte:'At most',gte:'At least'};
    const displayUnit = predicate.value===1 ? unit.replace(/s$/,'') : unit;
    return `${labels[predicate.kind]} ${predicate.value} ${displayUnit}`;
  }
  if (predicate.kind==='unique') return `${unit} unique by ${predicate.businessIdentifier}`;
  if ('then' in predicate) return `${predicateLabel(predicate.then,unit)} when ${predicate.condition}`;
  return predicate.kind==='exists' ? `${unit} exist` : `${unit} absent`;
}

function reviewedClaim(binding:ReviewedCookedBinding):ReviewedExternalObligations {
  return {requiredCases:[{scenario:'saved',repetition:1}],retryWindowMs:60000,
    obligations:binding.obligations.map(obligation=>{
      const predicate = predicateFor(obligation);
      return {id:obligation.id,semanticVersion:obligation.semanticVersion,effect:obligation.effect,unit:obligation.unit,
        text:predicateLabel(predicate,obligation.unit),predicate:{kind:'conditional',condition:binding.scenario,then:predicate}};
    })};
}

function aliases(prefix:string) {
  const seen = new Map<string,string>();
  return (value:string) => {
    // Preserve malformed values for validation rather than converting them into valid identities.
    if (typeof value!=='string' || !stableId.test(value)) return '';
    const known = seen.get(value);
    if (known) return known;
    const alias = `${prefix}-${seen.size+1}`;
    seen.set(value,alias);
    return alias;
  };
}

function redactReadback(readback:CookedReadback):CookedReadback {
  const owner = aliases('owner');
  const request = aliases('request');
  const record = aliases('record');
  const intent = readback.intent;
  return {...readback,intent:intent ? {...intent,owner:owner(intent.owner),retryOwner:owner(intent.retryOwner),
    requestKey:request(intent.requestKey),retryKey:request(intent.retryKey)} : intent,
    reads:Array.isArray(readback.reads) ? readback.reads.map(read=>{
      if (!read || !Array.isArray(read.records)) return read;
      const recordIdentifiers = read.recordIdentifiers;
      return {...read,records:read.records.map(record),...(recordIdentifiers ? {recordIdentifiers:Object.fromEntries(
        read.records.filter(id=>typeof id==='string' && Object.hasOwn(recordIdentifiers,id)).map(id=>[record(id),{
          ...(Object.hasOwn(recordIdentifiers[id] ?? {},'owner') ? {owner:owner(recordIdentifiers[id].owner)} : {}),
          ...(Object.hasOwn(recordIdentifiers[id] ?? {},'requestKey') ? {requestKey:request(recordIdentifiers[id].requestKey)} : {}),
          ...(Object.hasOwn(recordIdentifiers[id] ?? {},'ticketId') ? {ticketId:record(recordIdentifiers[id].ticketId)} : {})
        }]))} : {})};
    }) : readback.reads};
}

function verifiedNativeBoundary(record:CookedReadback) {
  const proof=record.native503;
  return Boolean(proof && proof.firstStatus===503 && proof.firstError===sourceText && proof.retryStatus===200 &&
    proof.beforeTickets===0 && proof.failureTickets===0 && proof.beforeReceipt===false && proof.failureReceipt===false &&
    /^[a-f0-9]{64}$/.test(proof.beforePayloadDigest) && proof.beforePayloadDigest===proof.failurePayloadDigest &&
    typeof proof.beforeObservedNs==='string' && typeof proof.failureObservedNs==='string' &&
    /^[1-9][0-9]{0,19}$/.test(proof.beforeObservedNs) && /^[1-9][0-9]{0,19}$/.test(proof.failureObservedNs) &&
    BigInt(proof.beforeObservedNs)<=BigInt(record.intent.firstNs) &&
    BigInt(record.intent.firstNs)<=BigInt(proof.failureObservedNs) &&
    BigInt(proof.failureObservedNs)<=BigInt(record.intent.retryNs));
}

function approvedBoundary(project:string,action:string,side:Side,coordinate:Side['cases'][number],
  retryWindowMs:number,record:CookedReadback|undefined,scenario:CookedScenario):record is CookedReadback {
  return authoritativeExternalCaseMatches(project,action,side,coordinate,retryWindowMs,record) &&
    record.conditions?.[scenario]==='established' && (scenario!==nativeScenario || verifiedNativeBoundary(record));
}

const effectForCheck = {'ticket-existence':'ticket','ticket-records':'ticket','held-credits':'held'} as const;
const checkDescriptions = {
  'ticket-existence':'Read one scoped ticket witness where present.',
  'ticket-records':'Read distinct ticket identities without asserting a complete collection.',
  'held-credits':'Read held credits from the same order identities already used for tickets.',
  'terminal-records':'Read the stored terminal record scope and completeness for the reviewed effects.'
};

function selectedPair(data:RunnerOutput,review:Review) {
  const sides = new Map([data.input.baseline,data.input.candidate].map(side=>[side.revision,side]));
  const baseline=sides.get(review.baseline),candidate=sides.get(review.candidate);
  if (!baseline || !candidate) throw new InputError('revision','runner evidence does not contain the reviewed revisions',409);
  return {...data.input,baseline,candidate};
}

function scopedReadTime(read:TrustedExternalReadback['reads'][number], caseReadback:TrustedExternalReadback) {
  return typeof read?.observedNs==='string' && /^[1-9][0-9]{0,19}$/.test(read.observedNs) &&
    BigInt(read.observedNs)>=BigInt(caseReadback.completedNs) && BigInt(read.observedNs)<=BigInt(caseReadback.cutoffNs);
}

function projectedRows(readback:TrustedExternalReadback,checks:Set<CookedCheckId>,effects:Set<string>) {
  if (checks.has('terminal-records')) return readback.reads;
  const reads = readback.reads.filter(read=>effects.has(read?.effect));
  const projected = reads.filter(read=>(read.effect==='ticket' && checks.has('ticket-records')) ||
    (read.effect==='held' && checks.has('held-credits'))).map(read=>({...read,complete:typeof read.complete==='boolean' ? false : read.complete}));
  if (checks.has('ticket-records') || !checks.has('ticket-existence')) return projected;
  const ticketReads = reads.filter(read=>read.effect==='ticket');
  if (ticketReads.some(read=>!Array.isArray(read.records) || read.count!==read.records.length ||
    typeof read.observedNs!=='string' || !/^[1-9][0-9]{0,19}$/.test(read.observedNs) ||
    typeof read.complete!=='boolean' || !read.records.every(id=>typeof id==='string' && stableId.test(id)) ||
    new Set(read.records).size!==read.records.length)) return projected;
  const sample = ticketReads.find(read=>scopedReadTime(read,readback) && read.records.length>0);
  return sample ? [...projected,{...sample,complete:false,count:1,records:sample.records.slice(0,1)}] : projected;
}

/** A server-owned runner is the only source of trusted Cooked terminal readbacks. */
export function createCookedService(db:DatabaseSync, options:Options = {}) {
  const clock=options.clock ?? Date.now;
  const snapshot=resolve(options.snapshot ?? '.local/cooked-clean');
  const active = new Map<string,{owner:string;phase:string;started:number;abort:AbortController;done?:Promise<unknown>}>();
  db.exec(`CREATE TABLE IF NOT EXISTS cooked_reviews (id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cooked_runs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL, expires INTEGER NOT NULL);`);
  const purge=()=>{
    db.prepare('DELETE FROM cooked_reviews WHERE expires<=?').run(clock());
    db.prepare('DELETE FROM cooked_runs WHERE expires<=?').run(clock());
  };
  const selectRow=(table:'cooked_reviews'|'cooked_runs',id:string,owner:string)=>{
    purge();
    const row=db.prepare('SELECT data,expires FROM '+table+' WHERE id=? AND owner=? AND expires>?').get(id,owner,clock());
    if (!row) throw new InputError('record','unavailable',404);
    return row;
  };
  const select = (table:'cooked_reviews'|'cooked_runs',id:string,owner:string)=>JSON.parse(String(selectRow(table,id,owner).data));
  const source=()=>options.skipSourceCheck ? authenticDigest : snapshotDigest(snapshot);
  async function defaultRunner(options:RunnerOptions) {
    if (!existsSync(resolve(snapshot,'.cooked-installation.json'))) {
      throw new InputError('installation','Cooked installation receipt is missing. Run scripts/cooked-prepare.mjs and configure COOKED_SOURCE_DIR.',503);
    }
    options.signal.throwIfAborted();
    return new Promise<RunnerOutput>((resolveResult,reject)=>{
      const worker=new Worker(new URL('../scripts/cooked-run-worker.mjs',import.meta.url),{
        workerData:{snapshot,mode:options.scenario===nativeScenario?'native-503':retryScenario}});
      let result:RunnerOutput|undefined;
      const abort=()=>worker.postMessage('abort');
      options.signal.addEventListener('abort',abort,{once:true});
      worker.on('message',message=>{
        if (message.kind==='phase') options.onProgress({phase:message.phase});
        if (message.kind==='result') result=message.result as RunnerOutput;
      });
      worker.once('error',reject);
      worker.once('exit',code=>{
        options.signal.removeEventListener('abort',abort);
        if (code===0 && result) resolveResult(result);
        else reject(new InputError('collector','Cooked collection could not verify its inputs or complete readback. Verify the prepared installation and retry.',503));
      });
    });
  }
  const runner=options.runner ?? defaultRunner;
  const verified = (evidence:RunnerOutput) => Boolean(options.skipSourceCheck || evidence.report.integrity?.dependencyDigest);
  function assertCurrent(owner:string,review:Review) {
    if (review.sourceDigest!==source() || (review.binding && options.validateBinding && !options.validateBinding(owner,review.binding))) {
      throw new InputError('review','source changed or approved mapping changed; review the guidance again',409);
    }
  }

  function selectInvestigationRun(owner:string,role:string,id:string):InvestigableRun {
    permitted(role);
    const data=select('cooked_runs',id,owner) as RunState;
    if (data.status!=='complete' || !data.review.binding || !verified(data.evidence)) {
      throw new InputError('run','investigation requires a saved comparison with a current reviewed binding',409);
    }
    const review = {...data.review,binding:data.review.binding};
    assertCurrent(owner,review);
    return {...data,review};
  }

  function calculate(data:RunnerOutput,review:Review,mode:'available'|'missing') {
    const lookup=new Map(data.readbacks);
    const binding = review.binding;
    const input = selectedPair(data,review);
    const trusted = mode==='available' ? (side:Side,coordinate:Side['cases'][number])=>{
      const record=lookup.get(side.revision);
      return binding?.scenario===nativeScenario ?
        approvedBoundary(input.project,input.action,side,coordinate,60000,record,nativeScenario) ? record : undefined : record;
    } : undefined;
    const result = binding ? evaluateExternalComparison(input,'engineer',trusted,reviewedClaim(binding)) :
      evaluateExternalComparison({...input,claim:cookedClaim},'engineer',trusted);
    const records=mode==='available' ? data.readbacks.map(([revision,row])=>({revision,effects:Array.isArray(row.reads) ?
      row.reads.filter(Boolean).map(read=>({effect:read.effect,count:read.count,complete:read.complete,
        records:Array.isArray(read.records) ? read.records.filter(id=>typeof id==='string' && stableId.test(id)) : []})) : []})) : [];
    const violated=result.candidate.status==='Refuted';
    const refs=violated ? result.candidate.clauses.flatMap(c=>c.witnesses.flatMap(w=>w.records.length ?
      w.records.map(id=>c.effect+': '+id) : [c.effect+': complete readback count '+w.count])) : [];
    const assumption='This is a synthetic release experiment and cannot establish an individual pickup status.';
    const endUser=binding?.scenario===nativeScenario?
      'The pickup service reported an error. Check whether a pickup ticket exists or ask for help before submitting another request.' :
      'A timeout does not establish whether your pickup request was recorded. Wait and seek assistance before trying again.';
    const recommendations:Recommendation[]=violated ? [
      {audience:'End user',text:endUser,evidence:refs,assumptions:[assumption]},
      {audience:'Support',text:'Do not assure a safe retry. Review the individual request using authorised evidence before advising the user.',evidence:refs,assumptions:[assumption]},
      {audience:'Developer',text:'Review duplicate protection for the affected pickup effects and rerun the same controlled case after a change.',evidence:refs,assumptions:[assumption]}
    ] : [
      {audience:'End user',text:endUser,evidence:[],assumptions:[assumption,'This wording is precautionary; no individual result was established.']},
      {audience:'Support',text:'Review the individual request using authorised evidence before advising the user.',evidence:[],assumptions:[assumption]},
      {audience:'Developer',text:'Review the available evidence and rerun incomplete cases before drawing a release conclusion.',evidence:[],assumptions:[assumption]}
    ];
    const observations=data.report.runs.map(item=>{
      const run=item as {build?:unknown;firstServerStatus?:unknown;callerFirstStatus?:unknown;retryServerStatus?:unknown;
        callerFirstStatusOrigin?:unknown;source?:unknown;after?:{ticket?:unknown;held?:unknown;used?:unknown;available?:unknown;totals?:unknown}};
      return {build:run.build,revision:run.build,firstServerStatus:run.firstServerStatus,callerFirstStatus:run.callerFirstStatus,
        retryServerStatus:run.retryServerStatus,callerFirstStatusOrigin:run.callerFirstStatusOrigin,source:run.source,
        after:mode==='available' ? {ticket:run.after?.ticket,held:run.after?.held,used:run.after?.used,
          available:run.after?.available,totals:run.after?.totals} : undefined};
    });
    const nativeObserved=binding?.scenario===nativeScenario && mode==='available' &&
      [input.baseline,input.candidate].every(side=>side.cases.some(coordinate=>
        approvedBoundary(input.project,input.action,side,coordinate,60000,lookup.get(side.revision),nativeScenario)));
    const claimEvidence=binding?.scenario===nativeScenario?{
      status:nativeObserved?'Observed in the controlled pre-write case':'Unverified for this run',
      trigger:sourceClaim.trigger,observed:nativeObserved,reason:nativeObserved?
        'The original HTTP 503 wording and unchanged independent pre-retry ledger were observed. Terminal readback determines the booking outcome.':
        'The native failure boundary requires matching stored ledger evidence from before the first attempt and after the 503.'}:sourceClaim;
    return {...result,binding,sourceClaim:binding ? claimEvidence : undefined,
      reviewDigest:review.materialDigest,evidenceDigest:digest({input:data.input,readbacks:data.readbacks,report:data.report}),
      evidenceState:mode,observations,records,recommendations,provenance:binding ?
        'Local synthetic Cooked HTTP runner and terminal SQLite readback' : 'Legacy synthetic Cooked fixture interpretation',
      integrity:data.report.integrity,delivery:'Unknown',derivation:'Held credits derive from the same pickup ticket records.'};
  }

  function visibleRun(data:CompleteRun) {
    const currentIntegrity = verified(data.evidence);
    return {id:data.id,reviewId:data.reviewId,status:data.status,finishedAt:data.finishedAt,sourceRunId:data.sourceRunId,
      elapsedMs:data.elapsedMs,evidenceRevision:data.evidenceRevision ?? 0,
      historical:!currentIntegrity,
      ...calculate(data.evidence,data.review,currentIntegrity ? data.mode : 'missing')};
  }

  function investigationScope(data:InvestigableRun) {
    const {binding,baseline,candidate,materialDigest:reviewDigest} = data.review;
    const guard=binding.scenario===nativeScenario?'native-fault-boundary':'retry-scope';
    const availableChecks:CookedCheckId[] = data.mode==='available' ? cookedCheckIds.filter(id=>
      (id!=='retry-scope'&&id!=='native-fault-boundary')||id===guard) : [guard];
    return {binding,baseline,candidate,reviewDigest,availableChecks,evidenceRevision:data.evidenceRevision ?? 0,
      evidenceDigest:digest({input:data.evidence.input,readbacks:data.evidence.readbacks,report:data.evidence.report})};
  }

  function assessInvestigation(data:InvestigableRun,requested:readonly CookedCheckId[]) {
    if (requested.length>cookedCheckIds.length || new Set(requested).size!==requested.length ||
      requested.some(id=>!cookedCheckIds.includes(id))) throw new InputError('checks','expected distinct approved Cooked checks');
    const pair = selectedPair(data.evidence,data.review);
    const review = reviewedClaim(data.review.binding);
    const scenario=data.review.binding.scenario;
    const guard=scenario===nativeScenario?'native-fault-boundary':'retry-scope';
    if (requested.includes(guard==='retry-scope'?'native-fault-boundary':'retry-scope'))
      throw new InputError('checks','approved checks must match the reviewed retry scenario');
    const sides = [...new Map([pair.baseline,pair.candidate].map(side=>[side.revision,side])).values()];
    const readbacks = new Map(data.evidence.readbacks);
    const correlated = new Map<string,TrustedExternalReadback>();
    for (const side of sides) {
      const record = readbacks.get(side.revision);
      const item = side.cases.find(item=>item.scenario==='saved' && item.repetition===1);
      if (item && (scenario!==nativeScenario || data.mode==='available') &&
        approvedBoundary(pair.project,pair.action,side,item,review.retryWindowMs,record,scenario)) correlated.set(side.revision,record);
    }

    const effectByObligation = new Map(review.obligations.map(obligation=>[obligation.id,obligation.effect]));
    const effects = new Set(effectByObligation.values());
    const performed = new Set<CookedCheckId>();
    const checks:InvestigationCheckResult[] = [];
    const evaluate = () => evaluateExternalComparison(pair,'engineer',side=>{
      if (!performed.has(guard)) return;
      const record = correlated.get(side.revision);
      if (record) return {...record,reads:projectedRows(record,performed,effects)};
    },review);
    let evaluated = evaluate();
    for (const id of requested) {
      if (id==='retry-scope' || id==='native-fault-boundary') {
        if (correlated.size) performed.add(id);
        const missing = sides.filter(side=>!correlated.has(side.revision)).map(side=>side.revision);
        checks.push({id,available:correlated.size>0,summary:correlated.size ?
          (scenario===nativeScenario?'Matched the native 503 to the unchanged pre-retry ledger, request, owner and payload.':
            'Matched the saved retry scenario to its device, request and payload.')+
            (missing.length ? ' No authenticated match for '+missing.join(', ')+'.' : '') :
          'No matching authorized failure boundary was available for the selected releases.'});
        evaluated = evaluate();
        continue;
      }
      if (data.mode==='missing' || !performed.has(guard)) {
        checks.push({id,available:false,summary:data.mode==='missing' ? 'The saved run has no available trusted ledger evidence.' :
          'Authenticate the saved retry scenario before reading durable records.'});
        continue;
      }
      performed.add(id);
      evaluated = evaluate();
      const relevant = new Set(review.obligations.filter(item=>id==='terminal-records' || item.effect===effectForCheck[id]).map(item=>item.id));
      const uniqueResults = [...new Map([evaluated.baseline,evaluated.candidate].map(side=>[side.revision,side])).values()];
      const state = uniqueResults.flatMap(side=>side.diagnostics.filter(row=>relevant.has(row.id)).map(row=>({...row,revision:side.revision})));
      const conflict = state.some(row=>row.reason==='Conflicting observations' || row.reason==='Conflicting record identity');
      const bounds = new Set(state.flatMap(row=>{
        if (row.lowerBound===undefined) return [];
        const effect = effectByObligation.get(row.id);
        const count = row.upperBound===undefined ? 'at least '+row.lowerBound : row.upperBound===row.lowerBound ?
          'exactly '+row.lowerBound : 'between '+row.lowerBound+' and '+row.upperBound;
        return [row.revision+' showed '+count+' for '+effect];
      }));
      const observed = bounds.size ? ' '+[...bounds].join('. ')+'.' :
        state.some(row=>row.status!=='Unresolved') ? '' : ' No usable bound was established.';
      checks.push({id,available:true,summary:checkDescriptions[id]+observed+(conflict ? ' Conflicting observations prevented certainty.' : ''),
        ...(conflict ? {conflict:true} : {})});
    }

    const outcomes = (side:typeof evaluated.baseline):InvestigationOutcome[]=>side.clauses.map(({id,effect,status})=>({id,effect,
      status:status==='Refuted' || status==='Supported in tested cases' ? status : 'Unresolved'}));
    return {...investigationScope(data),finding:evaluated.finding,checks,
      outcomes:{baseline:outcomes(evaluated.baseline),candidate:outcomes(evaluated.candidate)}};
  }
  return {
    guidance() { return {claim:cookedClaim,revisions:[{id:revisions[0],label:'Cooked 9016008 · authentic'},
      {id:revisions[1],label:'Seeded test mutant · duplicate protection removed'}],sourceDigest:source(),
      sourceRevision:'9016008fe72f8beda0ceb06d33056025e92b8fb4',mapping:[{effect:'ticket',source:'pickup:v1 order records',unit:'tickets'},
        {effect:'held',source:'derived from the same order records and pass',unit:'credits'}]}; },
    review(owner:string,role:string,input:Record<string,unknown>,binding?:ReviewedCookedBinding) {
      permitted(role);
      if (input.confirmed!==true || !revisions.includes(input.baseline as typeof revisions[number]) ||
        !revisions.includes(input.candidate as typeof revisions[number])) throw new InputError('review','select two revisions and explicitly confirm the interpretation');
      if (!binding || binding.id!==input.guidanceReviewId || binding.reviewer!==owner || binding.project!=='cooked' ||
        binding.decision!=='confirm' || !isCookedScenario(binding.scenario) || binding.revision!==binding.candidate.revision ||
        binding.candidate.text!==sourceText || binding.candidate.source.file!==sourceFile || !binding.interpretation.trim()) {
        throw new InputError('review','a current approved guidance review and explicit retry scenario are required',409);
      }
      const obligations = reviewedObligations(binding.obligations);
      if (!obligations.length || obligations.some(obligation=>!['ticket','held'].includes(obligation.effect) ||
        obligation.unit!==(obligation.effect==='ticket' ? 'tickets' : 'credits') ||
        obligation.evidenceRequirements.some(requirement=>requirement!==collector))) {
        throw new InputError('obligations','bind at least one Cooked effect to its unit and trusted collector');
      }
      const sourceDigest = source();
      const approved = {...binding,obligations};
      const value:Review = {id:randomUUID(),baseline:String(input.baseline),candidate:String(input.candidate),
        binding:approved,sourceDigest,reviewer:owner,reviewedAt:clock(),
        materialDigest:digest({binding:approved,sourceDigest,baseline:input.baseline,candidate:input.candidate})};
      assertCurrent(owner,value);
      purge();
      db.prepare('INSERT INTO cooked_reviews VALUES (?,?,?,?)').run(value.id,owner,JSON.stringify(value),clock()+ttl);
      return value;
    },
    start(owner:string,role:string,reviewId:string,sourceRunId?:string,authorised=()=>true) {
      permitted(role);
      if ([...active.values()].some(job=>job.owner===owner)) throw new InputError('run','Finish or cancel the active Cooked comparison first',409);
      const review = select('cooked_reviews',reviewId,owner) as Review;
      if (!review.binding) throw new InputError('review','approve a current guidance review before collecting evidence',409);
      assertCurrent(owner,review);
      const originalRow = sourceRunId ? selectRow('cooked_runs',sourceRunId,owner) : undefined;
      const original = originalRow ? JSON.parse(String(originalRow.data)) as RunState : undefined;
      if (original && (original.status!=='complete' || !verified(original.evidence) || original.review.sourceDigest!==review.sourceDigest ||
        original.review.binding?.scenario!==review.binding.scenario || original.review.binding.revision!==review.binding.revision)) {
        throw new InputError('evidence','the saved collection does not match the source and retry scenario',409);
      }
      const id=randomUUID();
      const expires = originalRow ? Number(originalRow.expires) : clock()+ttl;
      db.prepare('INSERT INTO cooked_runs VALUES (?,?,?,?)').run(id,owner,JSON.stringify({id,reviewId,status:'incomplete'}),expires);
      const job:{owner:string;phase:string;started:number;abort:AbortController;done?:Promise<unknown>} =
        {owner,phase:'queued',started:performance.now(),abort:new AbortController()};
      active.set(id,job);
      const store = db.prepare('UPDATE cooked_runs SET data=? WHERE id=? AND owner=?');
      const done = Promise.resolve().then(async()=>{
        const evidence = original?.status==='complete' ? original.evidence : await runner({signal:job.abort.signal,scenario:review.binding!.scenario,
          onProgress:({phase})=>{job.phase=phase;}});
        if (job.abort.signal.aborted || !authorised() ||
            !db.prepare('SELECT id FROM cooked_reviews WHERE id=? AND owner=? AND expires>?').get(reviewId,owner,clock()) ||
            !db.prepare('SELECT id FROM cooked_runs WHERE id=? AND owner=? AND expires>?').get(id,owner,clock())) {
          throw new InputError('run','collection cancelled or its review or session expired or was reset',409);
        }
        assertCurrent(owner,review);
        if (!verified(evidence)) throw new InputError('integrity','collector did not validate the prepared Cooked installation',409);
        if (evidence.input.project!=='cooked' || evidence.input.action!=='pickup' || evidence.input.baseline.adapter!==collector ||
          evidence.input.candidate.adapter!==collector || new Set(evidence.readbacks.map(([revision])=>revision)).size!==evidence.readbacks.length) {
          throw new InputError('evidence','collector output differs from the reviewed source mapping',409);
        }
        if (!options.skipSourceCheck && evidence.input.baseline.sourceDigest!==review.sourceDigest) throw new InputError('source','runner source differs from the reviewed revision',409);
        const readbacks = original?.status==='complete' ? evidence.readbacks : evidence.readbacks.map(
          ([revision,row]):[string,CookedReadback]=>[revision,redactReadback(row)]);
        const privateData:CompleteRun={id,reviewId,status:'complete',review,evidence:{...evidence,readbacks},mode:'available',
          finishedAt:clock(),sourceRunId,evidenceRevision:0,elapsedMs:Math.round(performance.now()-job.started)};
        const value=visibleRun(privateData);
        store.run(JSON.stringify(privateData),id,owner);
        return value;
      }).catch((error:unknown)=>{
        const reason = job.abort.signal.aborted ? 'Collection cancelled. Start a new comparison to collect evidence.' :
          error instanceof InputError ? error.message : 'Collector failed. Verify the prepared Cooked installation and start a new comparison.';
        store.run(JSON.stringify({id,reviewId,status:'incomplete',reason}),id,owner);
        if (error instanceof InputError && !job.abort.signal.aborted) throw error;
        throw new InputError('run',reason,job.abort.signal.aborted ? 409 : 503);
      }).finally(()=>active.delete(id));
      job.done=done;
      void done.catch(()=>undefined);
      return {id,done};
    },
    async run(owner:string,role:string,reviewId:string,sourceRunId?:string,authorised?:()=>boolean) {
      return this.start(owner,role,reviewId,sourceRunId,authorised).done;
    },
    get(owner:string,role:string,id:string) {
      permitted(role);
      const data=select('cooked_runs',id,owner) as RunState;
      if (data.status!=='complete') {
        const job=active.get(id);
        return job ? {id,reviewId:data.reviewId,status:'running',phase:job.phase,elapsedMs:Math.round(performance.now()-job.started)} :
          {id,reviewId:data.reviewId,status:'incomplete',reason:data.reason ?? 'Collection was interrupted before verified readback.'};
      }
      if (data.review.binding) assertCurrent(owner,data.review);
      return visibleRun(data);
    },
    cancel(owner:string,role:string,id:string) {
      permitted(role);
      select('cooked_runs',id,owner);
      const job=active.get(id);
      if (!job) throw new InputError('run','comparison is not running',409);
      job.abort.abort();
      return {id,status:'cancelling'};
    },
    reevaluate(owner:string,role:string,id:string,mode:unknown) {
      permitted(role);
      if (mode!=='available' && mode!=='missing') throw new InputError('evidence','expected available or missing');
      const data=select('cooked_runs',id,owner) as RunState;
      if (data.status!=='complete') throw new InputError('run','evidence collection is incomplete',409);
      if (!data.review.binding || !verified(data.evidence)) throw new InputError('review','historical comparisons require a fresh verified collection before re-evaluation',409);
      assertCurrent(owner,data.review);
      if (data.mode!==mode) data.evidenceRevision = (data.evidenceRevision ?? 0)+1;
      data.mode=mode;
      const result=visibleRun(data);
      db.prepare('UPDATE cooked_runs SET data=? WHERE id=? AND owner=?').run(JSON.stringify(data),id,owner);
      return result;
    },
    investigationSource(owner:string,role:string,runId:string) {
      const data = selectInvestigationRun(owner,role,runId);
      const {finding,recommendations} = calculate(data.evidence,data.review,data.mode);
      return {...investigationScope(data),finding,recommendations};
    },
    inspectInvestigation(owner:string,role:string,runId:string,checks:readonly CookedCheckId[]) {
      return assessInvestigation(selectInvestigationRun(owner,role,runId),checks);
    },
    list(owner:string,role:string) {
      permitted(role); purge();
      return db.prepare('SELECT id,data FROM cooked_runs WHERE owner=? AND expires>? ORDER BY rowid DESC').all(owner,clock())
        .map(row=>{const data=JSON.parse(String(row.data)) as RunState;return {id:row.id,
          status:active.has(data.id)?'running':data.status,reviewId:data.reviewId,
          ...(data.status==='complete' ? {finishedAt:data.finishedAt,baseline:data.review.baseline,candidate:data.review.candidate,
            historical:!verified(data.evidence),collection:data.sourceRunId?'reused':'stored'} : {finishedAt:null})};});
    },
    reset(owner:string) {
      for (const job of active.values()) if (job.owner===owner) job.abort.abort();
      db.prepare('DELETE FROM cooked_runs WHERE owner=?').run(owner);db.prepare('DELETE FROM cooked_reviews WHERE owner=?').run(owner);
    },
    async close() {
      for (const job of active.values()) job.abort.abort();
      await Promise.allSettled([...active.values()].map(job=>job.done));
    },
    sweep:purge
  };
}
