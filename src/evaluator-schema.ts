import { InputError } from './contracts.ts';
import { validatePredicate } from './obligations.ts';

type Obj = Record<string, unknown>;
const scope = ['application','run','revision','effect','request','owner','collector'];
function obj(v:unknown,p:string):Obj { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new InputError(p,'expected object'); return v as Obj; }
function str(v:unknown,p:string) { if (typeof v !== 'string' || !v.trim()) throw new InputError(p,'expected nonempty string'); }
function bool(v:unknown,p:string) { if(typeof v !== 'boolean') throw new InputError(p,'expected boolean'); }
function count(v:unknown,p:string) { if(!Number.isSafeInteger(v) || (v as number)<0) throw new InputError(p,'expected nonnegative integer'); }
function time(v:unknown,p:string) { if (!(typeof v==='bigint') && !(typeof v==='number' && Number.isSafeInteger(v)) && !(typeof v==='string' && /^-?(0|[1-9][0-9]*)$/.test(v))) throw new InputError(p,'expected integer time'); }
function nanos(v:unknown,p:string) { if(typeof v!=='string' || !/^[1-9][0-9]{0,19}$/.test(v) || BigInt(v)>18446744073709551615n) throw new InputError(p,'invalid nanosecond time'); }
function list(v:unknown,p:string):unknown[] { if(!Array.isArray(v)) throw new InputError(p,'expected array'); return v; }
function conditions(v:unknown,p:string) { const o=obj(v,p); for(const [k,x] of Object.entries(o)) if(!['established','not-established','unknown'].includes(x as string)) throw new InputError(p+'.'+k,'invalid condition'); }
function observation(v:unknown,p:string) {
 const o=obj(v,p); for(const f of scope) str(o[f],p+'.'+f);
 if(!['aggregate','records','telemetry','derived'].includes(o.kind as string)) throw new InputError(p+'.kind','invalid kind');
 count(o.count,p+'.count'); bool(o.complete,p+'.complete'); bool(o.terminal,p+'.terminal'); time(o.observedAt,p+'.observedAt');
 if(o.kind==='records' || o.records!==undefined) {
  const records=list(o.records,p+'.records'); if(o.kind==='records' && records.length!==o.count) throw new InputError(p+'.records','count does not match records');
  const seen=new Set<string>(); records.forEach((v,i)=>{const path=p+'.records['+i+']', r=obj(v,path); str(r.id,path+'.id'); if(seen.has(r.id as string)) throw new InputError(path+'.id','duplicate record'); seen.add(r.id as string); if(r.identifiers!==undefined) for(const [k,x] of Object.entries(obj(r.identifiers,path+'.identifiers'))) str(x,path+'.identifiers.'+k); });
 }
}
function readback(v:unknown,p:string) {
 const r=obj(v,p); for(const f of ['project','action','revision','sourceDigest','configDigest','scenario','logicalRequest','cutoffNs','completedNs']) str(r[f],p+'.'+f);
 for(const f of ['cutoffNs','completedNs']) nanos(r[f],p+'.'+f);
 count(r.repetition,p+'.repetition'); list(r.terminalAttempts,p+'.terminalAttempts').forEach((v,i)=>count(v,p+'.terminalAttempts['+i+']'));
 const intent=obj(r.intent,p+'.intent'); for(const f of ['owner','retryOwner','requestKey','retryKey','payloadDigest','retryPayloadDigest','firstNs','retryNs']) str(intent[f],p+'.intent.'+f);
 for(const f of ['firstNs','retryNs']) nanos(intent[f],p+'.intent.'+f);
 if(r.conditions!==undefined) conditions(r.conditions,p+'.conditions');
 list(r.reads,p+'.reads').forEach((v,i)=>{const q=p+'.reads['+i+']', x=obj(v,q); str(x.effect,q+'.effect'); count(x.count,q+'.count'); nanos(x.observedNs,q+'.observedNs'); bool(x.complete,q+'.complete'); const records=list(x.records,q+'.records'); records.forEach((r,j)=>str(r,q+'.records['+j+']')); if(records.length!==x.count || new Set(records).size!==records.length) throw new InputError(q+'.records','records must be distinct and match count'); if(x.recordIdentifiers!==undefined) for(const [k,ids] of Object.entries(obj(x.recordIdentifiers,q+'.recordIdentifiers'))) for(const [key,val] of Object.entries(obj(ids,q+'.recordIdentifiers.'+k))) str(val,q+'.recordIdentifiers.'+k+'.'+key); });
}
function keys(v:unknown,p:string,allowed:string[]) { const o=obj(v,p); for(const k of Object.keys(o)) if(!allowed.includes(k)) throw new InputError(p+'.'+k,'unknown field'); return o; }
function predicateKeys(v:unknown,p:string) { const o=obj(v,p); const allowed = o.kind==='eq'||o.kind==='lte'||o.kind==='gte' ? ['kind','value'] : o.kind==='unique' ? ['kind','businessIdentifier'] : o.kind==='conditional'||o.kind==='required-effect' ? ['kind','condition','then'] : ['kind']; keys(o,p,allowed); if(o.then!==undefined) predicateKeys(o.then,p+'.then'); }
function strictV2(d:Obj) {
 if(d.operation==='obligation') {
  predicateKeys(d.predicate,'predicate'); keys(d.context,'context',[...scope,'boundary','cutoff','boundaryKind']);
  list(d.observations,'observations').forEach((v,i)=>{const p='observations['+i+']',o=keys(v,p,[...scope,'kind','count','records','complete','terminal','observedAt']); if(o.records!==undefined) list(o.records,p+'.records').forEach((v,j)=>keys(v,p+'.records['+j+']',['id','identifiers']));}); return;
 }
 const c=keys(d.comparison,'comparison',['schemaVersion','project','action','policy','baseline','candidate','claim']);
 for(const side of ['baseline','candidate']) {const p='comparison.'+side, o=keys(c[side],p,['revision','sourceDigest','configDigest','adapter','cases']); list(o.cases,p+'.cases').forEach((v,i)=>keys(v,p+'.cases['+i+']',['scenario','repetition','logicalRequest','cutoffNs','payloadDigest','attempts']));}
 function coordinates(v:unknown,p:string) { list(v,p).forEach((x,i)=>keys(x,p+'['+i+']',['scenario','repetition'])); }
 if(d.operation==='imported-comparison') {const p='comparison.claim', x=keys(c.claim,p,['schemaVersion','id','revision','text','audience','trigger','retryCount','retryWindowMs','boundary','confirmed','requiredCases','clauses']); coordinates(x.requiredCases,p+'.requiredCases'); list(x.clauses,p+'.clauses').forEach((v,i)=>keys(v,p+'.clauses['+i+']',['effect','unit','operator','value','text','start','end'])); return;}
 const r=keys(d.reviewed,'reviewed',['requiredCases','retryWindowMs','obligations','adapterCompatibility']); coordinates(r.requiredCases,'reviewed.requiredCases'); list(r.obligations,'reviewed.obligations').forEach((v,i)=>{const p='reviewed.obligations['+i+']', o=keys(v,p,['id','semanticVersion','effect','unit','text','predicate']); predicateKeys(o.predicate,p+'.predicate');});
 if(r.adapterCompatibility!==undefined) { const p='reviewed.adapterCompatibility',o=keys(r.adapterCompatibility,p,['baselineAdapter','candidateAdapter','authority','boundary','effects']); list(o.effects,p+'.effects').forEach((v,i)=>keys(v,p+'.effects['+i+']',['effect','unit'])); }
 list(d.readbacks,'readbacks').forEach((v,i)=>{const p='readbacks['+i+']',o=keys(v,p,['project','action','revision','sourceDigest','configDigest','scenario','repetition','logicalRequest','cutoffNs','completedNs','terminalAttempts','intent','conditions','reads']); keys(o.intent,p+'.intent',['owner','retryOwner','requestKey','retryKey','payloadDigest','retryPayloadDigest','firstNs','retryNs']); list(o.reads,p+'.reads').forEach((v,j)=>keys(v,p+'.reads['+j+']',['effect','count','observedNs','complete','records','recordIdentifiers']));});
}
/** Executable transport schema; comparison semantic constraints are checked by the evaluator. */
export function validateEnvelope(input:unknown):Obj {
 const d=obj(input,'input'); if(d.schemaVersion!==1 && d.schemaVersion!==2) throw new InputError('schemaVersion','expected 1 or 2');
 if(!['obligation','reviewed-comparison','imported-comparison'].includes(d.operation as string)) throw new InputError('operation','unsupported operation');
 if(d.schemaVersion===2) { const allowed = d.operation==='obligation' ? ['schemaVersion','operation','predicate','context','observations','conditions'] : d.operation==='reviewed-comparison' ? ['schemaVersion','operation','comparison','reviewed','readbacks'] : ['schemaVersion','operation','comparison']; for(const key of Object.keys(d)) if(!allowed.includes(key)) throw new InputError(key,'unknown field'); }
 if(d.operation==='obligation') {
  validatePredicate(d.predicate); const c=obj(d.context,'context'); for(const f of scope) str(c[f],'context.'+f); time(c.boundary,'context.boundary'); time(c.cutoff,'context.cutoff'); if(typeof c.boundary !== typeof c.cutoff || BigInt(c.boundary as string|number|bigint)>BigInt(c.cutoff as string|number|bigint)) throw new InputError('context.boundary','boundary must not exceed cutoff and time representations must match'); if(c.boundaryKind!==undefined && c.boundaryKind!=='current' && c.boundaryKind!=='terminal') throw new InputError('context.boundaryKind','invalid boundary');
  list(d.observations,'observations').forEach((v,i)=>observation(v,'observations['+i+']')); if(d.conditions!==undefined) conditions(d.conditions,'conditions');
 } else {
  obj(d.comparison,'comparison');
  if(d.operation==='reviewed-comparison') { obj(d.reviewed,'reviewed'); list(d.readbacks,'readbacks').forEach((v,i)=>readback(v,'readbacks['+i+']')); }
 }
 if(d.schemaVersion===2) strictV2(d);
 return d;
}

export function validateDiagnostic(value:unknown, path='diagnostic'):void {
 const d=obj(value,path); str(d.field,path+'.field'); str(d.code,path+'.code'); str(d.message,path+'.message'); bool(d.mayContinue,path+'.mayContinue'); bool(d.affectsCompleteness,path+'.affectsCompleteness');
 if(d.index!==undefined) count(d.index,path+'.index'); if(d.effect!==undefined) str(d.effect,path+'.effect');
}
function status(v:unknown,p:string) { if(!['Supported in tested cases','Refuted','Unresolved'].includes(v as string)) throw new InputError(p,'invalid status'); }
function applicability(v:unknown,p:string) { if(!['applicable','not-applicable','applicability-unresolved'].includes(v as string)) throw new InputError(p,'invalid applicability'); }
function comparisonSide(v:unknown,p:string) {
 const side=obj(v,p); status(side.status,p+'.status'); applicability(side.applicability,p+'.applicability');
 list(side.clauses,p+'.clauses').forEach((v,i)=>{const q=p+'.clauses['+i+']',c=obj(v,q); status(c.status,q+'.status'); applicability(c.applicability,q+'.applicability'); count(c.tested,q+'.tested'); count(c.required,q+'.required'); const coverage=obj(c.coverage,q+'.coverage'); for(const k of ['applicable','notApplicable','applicabilityUnresolved','decisive']) count(coverage[k],q+'.coverage.'+k); list(c.witnesses,q+'.witnesses');});
 list(side.diagnostics,p+'.diagnostics').forEach((v,i)=>{const q=p+'.diagnostics['+i+']',d=obj(v,q); status(d.status,q+'.status'); applicability(d.applicability,q+'.applicability'); list(d.excludedObservations,q+'.excludedObservations').forEach((x,j)=>validateDiagnostic(x,q+'.excludedObservations['+j+']'));});
}
/** Executable schema for the two successful public response envelopes. */
export function validateOutput(value:unknown):void {
 const o=obj(value,'output');
 if(o.valid===true) { if(o.schemaVersion!==1 && o.schemaVersion!==2) throw new InputError('output.schemaVersion','invalid version'); str(o.operation,'output.operation'); return; }
 if(o.schemaVersion!==1 && o.schemaVersion!==2) throw new InputError('output.schemaVersion','invalid version');
 if(!['obligation','reviewed-comparison','imported-comparison'].includes(o.operation as string)) throw new InputError('output.operation','invalid operation');
 if(o.authority!==(o.operation==='imported-comparison' ? 'unverified import' : 'operator-supplied readback')) throw new InputError('output.authority','invalid authority');
 const result=obj(o.result,'output.result');
 if(o.operation==='obligation') { if(!['Supported in tested cases','Refuted','Unresolved'].includes(result.status as string)) throw new InputError('output.result.status','invalid status'); str(result.reason,'output.result.reason'); if(!['applicable','not-applicable','applicability-unresolved'].includes(result.applicability as string)) throw new InputError('output.result.applicability','invalid applicability'); list(result.excludedObservations,'output.result.excludedObservations').forEach((v,i)=>{const p='output.result.excludedObservations['+i+']',x=obj(v,p); count(x.index,p+'.index'); str(x.code,p+'.code'); str(x.field,p+'.field'); str(x.message,p+'.message'); bool(x.mayContinue,p+'.mayContinue'); bool(x.affectsCompleteness,p+'.affectsCompleteness');}); list(result.witnesses,'output.result.witnesses').forEach((x,i)=>str(x,'output.result.witnesses['+i+']')); }
 else { str(result.finding,'output.result.finding'); comparisonSide(result.baseline,'output.result.baseline'); comparisonSide(result.candidate,'output.result.candidate'); if(!['evaluated','unsupported-adapter','incomparable-evidence'].includes(result.comparisonDisposition as string)) throw new InputError('output.result.comparisonDisposition','invalid disposition'); list(result.evidenceDiagnostics,'output.result.evidenceDiagnostics').forEach((x,i)=>validateDiagnostic(x,'output.result.evidenceDiagnostics['+i+']')); list(result.transitions,'output.result.transitions').forEach((x,i)=>{const p='output.result.transitions['+i+']',t=obj(x,p); str(t.id,p+'.id'); str(t.transition,p+'.transition'); for(const side of ['baseline','candidate']) if(t[side]!==undefined && t[side]!==null) {const o=obj(t[side],p+'.'+side); status(o.status,p+'.'+side+'.status'); applicability(o.applicability,p+'.'+side+'.applicability'); }}); }
}
