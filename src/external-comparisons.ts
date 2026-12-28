import { digest, InputError } from './contracts.ts';
import { compareObligations } from './evaluate.ts';
import { evaluateObligation, validatePredicate } from './obligations.ts';
import type { Applicability, ConditionEvidence, Observation, Predicate } from './obligations.ts';

type Role = 'engineer' | 'reviewer';
type Clause = { effect:string; unit:string; operator:'eq'|'lte'|'gte'|'exists'|'absent'; value:number; text:string; start:number; end:number };
type CaseCoordinate = { scenario:string; repetition:number };
type Case = CaseCoordinate & { logicalRequest:string; cutoffNs:string; payloadDigest:string; attempts:number };
type Side = { revision:string; sourceDigest:string; configDigest:string; adapter:string; cases:Case[] };
type ScenarioScope = { requiredCases:readonly CaseCoordinate[]; retryWindowMs:number };
type Claim = { schemaVersion:1; id:string; revision:number; text:string; audience:string; trigger:'timeout'; retryCount:number;
  boundary:'terminal'; confirmed:true; clauses:Clause[] } & ScenarioScope;
export type ReviewedExternalObligation = { id:string; semanticVersion:string; effect:string; unit:string; text:string; predicate:Predicate };
type ReviewedAdapterCompatibility = {baselineAdapter:string;candidateAdapter:string;
  authority:'operator-reviewed-readback'|'unverified';boundary:'terminal'|'current';effects:readonly {effect:string;unit:string}[]};
export type ReviewedExternalObligations = ScenarioScope & { obligations:readonly ReviewedExternalObligation[];
  adapterCompatibility?:ReviewedAdapterCompatibility };
export type TrustedExternalReadback = { project:string; action:string; revision:string; sourceDigest:string; configDigest:string;
  scenario:string; repetition:number; logicalRequest:string; cutoffNs:string; completedNs:string; terminalAttempts:number[];
  intent:{ owner:string; retryOwner:string; requestKey:string; retryKey:string; payloadDigest:string; retryPayloadDigest:string;
    firstNs:string; retryNs:string };
  conditions?:ConditionEvidence;
  reads:{effect:string;count:number;observedNs:string;complete:boolean;records:string[];
    recordIdentifiers?:Record<string,Record<string,string>>}[] };
export type TrustedExternalCollector = (side:Side,caseEntry:Case) => TrustedExternalReadback | undefined;
type Coverage = {applicable:number;notApplicable:number;applicabilityUnresolved:number;decisive:number};
type ClauseResult<T> = T & {status:string;tested:number;required:number;applicability:Applicability;coverage:Coverage;
  witnesses:(CaseCoordinate & {count:number;records:string[]})[]};
type SideResult<T> = Omit<Side,'cases'> & {status:string;applicability:Applicability;clauses:ClauseResult<T>[]};
type Disposition = 'evaluated'|'unsupported-adapter'|'incomparable-evidence';
type EvidenceDiagnostic = { index?:number;field:string;code:string;message:string;effect?:string;mayContinue:boolean;
  affectsCompleteness:boolean;side?:'baseline'|'candidate';scenario?:string;repetition?:number };
type ExternalResult<T> = ReturnType<typeof compareObligations> & {schemaVersion:1;project:string;action:string;policy:string;
  baseline:SideResult<T>;candidate:SideResult<T>;materialDigest:string;conditions:string;
  comparisonDisposition:Disposition;evidenceDiagnostics:EvidenceDiagnostic[]};
type ImportedResult = ExternalResult<Clause> & {mode:'imported comparison';claim:Claim;baseline:DiagnosticSide<Clause>;candidate:DiagnosticSide<Clause>};
type CaseDiagnostic = CaseCoordinate & Omit<ReturnType<typeof evaluateObligation>,'witnesses'> & {id:string};
type DiagnosticSide<T> = SideResult<T> & {diagnostics:CaseDiagnostic[]};
type ReviewedSide = DiagnosticSide<ReviewedExternalObligation>;
type ReviewedResult = ExternalResult<ReviewedExternalObligation> & {mode:'reviewed comparison';reviewed:ReviewedExternalObligations;
  baseline:ReviewedSide;candidate:ReviewedSide};

const idPattern=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const hashPattern=/^[a-f0-9]{64}$/;
const nanosPattern=/^[1-9][0-9]{0,19}$/;
const validTime = (value: unknown): value is string => typeof value === 'string' && nanosPattern.test(value) &&
  BigInt(value) <= 18446744073709551615n;
function obj(value:unknown,field:string):Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new InputError(field,'expected an object');
  return value as Record<string,unknown>;
}
function name(value:unknown,field:string) {
  if(typeof value!=='string'||!idPattern.test(value)) throw new InputError(field,'expected a stable identifier');
  return value;
}
function hash(value:unknown,field:string) {
  if(typeof value!=='string'||!hashPattern.test(value)) throw new InputError(field,'expected a SHA-256 digest');
  return value;
}
function number(value:unknown,field:string,min:number,max:number) {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max) throw new InputError(field,'out of range');
  return value;
}
function time(value:unknown,field:string) {
  if(!validTime(value)) throw new InputError(field,'invalid nanosecond time');
  return value;
}
function list(value:unknown,field:string,max:number) {
  if(!Array.isArray(value)||value.length<1||value.length>max) throw new InputError(field,'invalid list length');
  return value;
}
function coordinate(value:unknown,field:string) {
  const item=obj(value,field);
  return {scenario:name(item.scenario,field+'.scenario'),repetition:number(item.repetition,field+'.repetition',1,100)};
}
const caseKey=(item:CaseCoordinate)=>item.scenario+':'+item.repetition;
function requiredCoordinates(value:unknown,field:string) {
  const cases=list(value,field,64).map((item,index)=>coordinate(item,field+'['+index+']'));
  if(new Set(cases.map(caseKey)).size!==cases.length) throw new InputError(field,'duplicate scenario');
  return cases;
}
function validateClaim(value:unknown):Claim {
  const claim=obj(value,'claim');
  if(claim.schemaVersion!==1||claim.confirmed!==true) throw new InputError('claim.confirmed','reviewed version 1 required');
  const text=claim.text;
  if(typeof text!=='string'||!text||text.length>5000) throw new InputError('claim.text','invalid guide text');
  if(claim.trigger!=='timeout'||claim.boundary!=='terminal') throw new InputError('claim.boundary','unsupported trigger or boundary');
  const requiredCases=requiredCoordinates(claim.requiredCases,'claim.requiredCases');
  const clauses=list(claim.clauses,'claim.clauses',16).map((value,index):Clause=>{
    const field='claim.clauses['+index+']';
    const c=obj(value,field);
    const start=number(c.start,field+'.start',0,text.length);
    const end=number(c.end,field+'.end',start+1,text.length);
    if(typeof c.text!=='string'||text.slice(start,end)!==c.text||text.indexOf(c.text)!==start||text.indexOf(c.text,start+1)!==-1) {
      throw new InputError(field,'source span changed or ambiguous');
    }
    if(c.operator!=='eq'&&c.operator!=='lte'&&c.operator!=='gte'&&c.operator!=='exists'&&c.operator!=='absent') throw new InputError(field+'.operator','unsupported predicate');
    if(typeof c.unit!=='string'||!c.unit.trim()||c.unit.length>80||/[\x00-\x1f]/.test(c.unit)) throw new InputError(field+'.unit','expected a unit');
    return {effect:name(c.effect,field+'.effect'),unit:c.unit.trim(),operator:c.operator,value:number(c.value,field+'.value',0,100000),
      text:c.text,start,end};
  });
  if(new Set(clauses.map(c=>c.effect)).size!==clauses.length) throw new InputError('claim.clauses','duplicate effect');
  return {schemaVersion:1,id:name(claim.id,'claim.id'),revision:number(claim.revision,'claim.revision',1,100000),
    text,audience:name(claim.audience,'claim.audience'),trigger:'timeout',retryCount:number(claim.retryCount,'claim.retryCount',1,1),
    retryWindowMs:number(claim.retryWindowMs,'claim.retryWindowMs',1,86400000),boundary:'terminal',confirmed:true,requiredCases,clauses};
}
function validateReviewed(value:unknown):ReviewedExternalObligations {
  const review=obj(value,'reviewed');
  const requiredCases=requiredCoordinates(review.requiredCases,'reviewed.requiredCases');
  const retryWindowMs=number(review.retryWindowMs,'reviewed.retryWindowMs',1,86400000);
  const obligations=list(review.obligations,'reviewed.obligations',32).map((value,index):ReviewedExternalObligation=>{
    const field='reviewed.obligations['+index+']';
    const obligation=obj(value,field);
    const {unit,text,predicate}=obligation;
    if(typeof unit!=='string'||!unit.trim()||unit.length>128||/[\x00-\x1f]/.test(unit)) throw new InputError(field+'.unit','expected a unit');
    if(typeof text!=='string'||!text.trim()||text.length>5000) throw new InputError(field+'.text','expected a reviewed label');
    validatePredicate(predicate);
    return {id:name(obligation.id,field+'.id'),semanticVersion:name(obligation.semanticVersion,field+'.semanticVersion'),
      effect:name(obligation.effect,field+'.effect'),unit:unit.trim(),text,predicate};
  });
  if(new Set(obligations.map(obligation=>obligation.id)).size!==obligations.length)
    throw new InputError('reviewed.obligations','duplicate identity');
  const raw=review.adapterCompatibility;
  if (raw===undefined) return {requiredCases,retryWindowMs,obligations};
  const mapping=obj(raw,'reviewed.adapterCompatibility');
  if (mapping.authority!=='operator-reviewed-readback' && mapping.authority!=='unverified')
    throw new InputError('reviewed.adapterCompatibility.authority','invalid authority');
  if (mapping.boundary!=='terminal' && mapping.boundary!=='current')
    throw new InputError('reviewed.adapterCompatibility.boundary','invalid boundary');
  const effects=list(mapping.effects,'reviewed.adapterCompatibility.effects',32).map((value,index)=>{
    const field='reviewed.adapterCompatibility.effects['+index+']';
    const entry=obj(value,field);
    if (typeof entry.unit!=='string'||!entry.unit.trim()||entry.unit.length>128||/[\x00-\x1f]/.test(entry.unit))
      throw new InputError(field+'.unit','expected a unit');
    return {effect:name(entry.effect,field+'.effect'),unit:entry.unit.trim()};
  });
  if (new Set(effects.map(effect=>effect.effect)).size!==effects.length)
    throw new InputError('reviewed.adapterCompatibility.effects','duplicate effect');
  return {requiredCases,retryWindowMs,obligations,adapterCompatibility:{
    baselineAdapter:name(mapping.baselineAdapter,'reviewed.adapterCompatibility.baselineAdapter'),
    candidateAdapter:name(mapping.candidateAdapter,'reviewed.adapterCompatibility.candidateAdapter'),
    authority:mapping.authority,boundary:mapping.boundary,effects}};
}

function validatePair(data:Record<string,unknown>,scope:ScenarioScope) {
  const baseline=validateSide(data.baseline,'baseline',scope);
  const candidate=validateSide(data.candidate,'candidate',scope);
  for(const left of baseline.cases) {
    const right=candidate.cases.find(item=>caseKey(item)===caseKey(left));
    if(right && left.payloadDigest!==right.payloadDigest)
      throw new InputError('candidate.cases.payloadDigest','matched scenarios require equivalent payload');
  }
  return {baseline,candidate};
}

/** Check the comparison transport without invoking a collector or evaluating predicates. */
export function validateExternalComparisonInput(input:unknown,reviewed?:ReviewedExternalObligations) {
  const data=obj(input,'comparison');
  if(data.schemaVersion!==1) throw new InputError('schemaVersion','unsupported version');
  const project=name(data.project,'project');
  const action=name(data.action,'action');
  const policy=name(data.policy,'policy');
  const scope=reviewed===undefined ? validateClaim(data.claim) : validateReviewed(reviewed);
  return {project,action,policy,scope,...validatePair(data,scope)};
}
function validateSide(value:unknown,field:string,scope:ScenarioScope):Side {
  const side=obj(value,field);
  if(!Array.isArray(side.cases)||side.cases.length>64) throw new InputError(field+'.cases','invalid list length');
  const cases=side.cases.map((value,index)=>{
    const path=field+'.cases['+index+']';
    const item=obj(value,path);
    const coordinateValue=coordinate(item,path);
    if(!scope.requiredCases.some(required=>caseKey(required)===caseKey(coordinateValue))) throw new InputError(path,'case outside claim scope');
    return {...coordinateValue,logicalRequest:name(item.logicalRequest,path+'.logicalRequest'),cutoffNs:time(item.cutoffNs,path+'.cutoffNs'),
      payloadDigest:hash(item.payloadDigest,path+'.payloadDigest'),attempts:number(item.attempts,path+'.attempts',1,2)};
  });
  if(new Set(cases.map(caseKey)).size!==cases.length) throw new InputError(field+'.cases','duplicate scenario');
  if(new Set(cases.map(c=>c.logicalRequest)).size!==cases.length) throw new InputError(field+'.cases','request identities must be distinct across scenarios');
  return {revision:name(side.revision,field+'.revision'),sourceDigest:hash(side.sourceDigest,field+'.sourceDigest'),
    configDigest:hash(side.configDigest,field+'.configDigest'),adapter:name(side.adapter,field+'.adapter'),cases};
}

/** Check scope and timing after the server has authenticated the collector. */
export function authoritativeExternalCaseMatches(project:string,action:string,side:Side,item:Case,retryWindowMs:number,
  readback:TrustedExternalReadback|undefined):readback is TrustedExternalReadback {
  if(!readback || readback.project!==project || readback.action!==action || readback.revision!==side.revision ||
    readback.sourceDigest!==side.sourceDigest || readback.configDigest!==side.configDigest ||
    readback.scenario!==item.scenario || readback.repetition!==item.repetition || readback.logicalRequest!==item.logicalRequest ||
    readback.cutoffNs!==item.cutoffNs || !validTime(item.cutoffNs) || !validTime(readback.completedNs) ||
    BigInt(readback.completedNs)>BigInt(item.cutoffNs) || !Array.isArray(readback.terminalAttempts) ||
    readback.terminalAttempts.length!==2 || ![1,2].every(attempt=>readback.terminalAttempts.includes(attempt)) ||
    item.attempts!==2 || !Array.isArray(readback.reads) || !Number.isSafeInteger(retryWindowMs) || retryWindowMs<1) return false;
  const intent=readback.intent;
  return Boolean(intent && typeof intent.owner==='string' && idPattern.test(intent.owner) && intent.owner===intent.retryOwner &&
    typeof intent.requestKey==='string' && idPattern.test(intent.requestKey) && intent.requestKey===intent.retryKey &&
    intent.payloadDigest===item.payloadDigest && intent.retryPayloadDigest===item.payloadDigest &&
    validTime(intent.firstNs) && validTime(intent.retryNs) && BigInt(intent.firstNs)<=BigInt(intent.retryNs) &&
    BigInt(intent.retryNs)-BigInt(intent.firstNs)<=BigInt(retryWindowMs)*1000000n && BigInt(intent.retryNs)<=BigInt(readback.completedNs));
}

/** Readbacks and reviewed obligations are supplied by the server. The input is an untrusted transport. */
export function evaluateExternalComparison(input:unknown,role:Role,collector?:TrustedExternalCollector):ImportedResult;
export function evaluateExternalComparison(input:unknown,role:Role,collector:TrustedExternalCollector|undefined,
  reviewed:ReviewedExternalObligations):ReviewedResult;
export function evaluateExternalComparison(input:unknown,role:Role,collector?:TrustedExternalCollector,
  reviewed?:ReviewedExternalObligations):ImportedResult|ReviewedResult {
  if(role!=='engineer'&&role!=='reviewer') throw new InputError('role','reviewer access required',403);
  const data=obj(input,'comparison');
  if(data.schemaVersion!==1) throw new InputError('schemaVersion','unsupported version');
  const project=name(data.project,'project');
  const action=name(data.action,'action');
  const policy=name(data.policy,'policy');
  const conditions='Terminal authoritative readback is required. Imported observations do not establish a durable write.';
  if (reviewed!==undefined) {
    const review=validateReviewed(reviewed);
    const {baselineInput,candidateInput,...result}=evaluatePair(review,review.obligations.map(obligation=>({id:obligation.id,version:obligation.semanticVersion,
      predicate:obligation.predicate,output:obligation})),review.adapterCompatibility);
    return {schemaVersion:1,mode:'reviewed comparison',project,action,policy,reviewed:review,...result,
      materialDigest:digest({project,action,policy,reviewed:review,baseline:baselineInput,candidate:candidateInput}),conditions};
  }
  const claim=validateClaim(data.claim);
  const {baselineInput,candidateInput,...result}=evaluatePair(claim,claim.clauses.map(clause=>({
      id:clause.effect,version:claim.revision,predicate:{kind:clause.operator,value:clause.value},output:clause})));
  return {schemaVersion:1,mode:'imported comparison',project,action,policy,claim,...result,
    materialDigest:digest({project,action,policy,claim,baseline:baselineInput,candidate:candidateInput}),conditions};

  function evaluatePair<T extends {effect:string;unit:string}>(scenario:ScenarioScope,
    obligations:{id:string;version:string|number;predicate:Predicate;output:T}[],mapping?:ReviewedAdapterCompatibility) {
    const {baseline:baselineInput,candidate:candidateInput}=validatePair(data,scenario);
    const evidenceDiagnostics:EvidenceDiagnostic[]=[];
    let comparisonDisposition:Disposition='evaluated';
    if (!mapping && baselineInput.adapter!==candidateInput.adapter) {
      comparisonDisposition='unsupported-adapter';
      evidenceDiagnostics.push({field:'candidate.adapter',code:'adapter-compatibility-required',
        message:'Different adapters require a reviewed mapping for the compared effects.',mayContinue:false,affectsCompleteness:true});
    } else if (mapping && mapping.boundary!=='terminal') {
      comparisonDisposition='incomparable-evidence';
      evidenceDiagnostics.push({field:'reviewed.adapterCompatibility.boundary',code:'adapter-boundary-mismatch',
        message:'The comparison requires matching terminal evidence boundaries.',mayContinue:false,affectsCompleteness:true});
    } else if (mapping && mapping.authority!=='operator-reviewed-readback') {
      comparisonDisposition='incomparable-evidence';
      evidenceDiagnostics.push({field:'reviewed.adapterCompatibility.authority',code:'adapter-authority-mismatch',
        message:'A reviewed adapter mapping requires authorized readback on both sides.',mayContinue:false,affectsCompleteness:true});
    } else if (mapping && (mapping.baselineAdapter!==baselineInput.adapter || mapping.candidateAdapter!==candidateInput.adapter ||
      mapping.effects.length!==new Set(obligations.map(({output})=>output.effect)).size ||
      obligations.some(({output})=>!mapping.effects.some(effect=>effect.effect===output.effect && effect.unit===output.unit)))) {
      comparisonDisposition='incomparable-evidence';
      evidenceDiagnostics.push({field:'reviewed.adapterCompatibility',code:'adapter-effect-binding-mismatch',
        message:'The reviewed adapters, effect identities and units must match both sides of the comparison.',mayContinue:false,affectsCompleteness:true});
    }
    const baseline=evaluate(baselineInput,'baseline'),candidate=evaluate(candidateInput,'candidate');
    const transitions=(side:typeof baseline)=>side.clauses.map((clause,index)=>{
      const {id,version}=obligations[index];
      const applicableCases=side.applicableCases.get(id);
      return {id,version,status:clause.status,applicability:clause.applicability,...(applicableCases?{applicableCases}:{})};
    });
    const comparison=compareObligations(transitions(baseline),transitions(candidate));
    const {applicableCases:_left,...baselineResult}=baseline;
    const {applicableCases:_right,...candidateResult}=candidate;
    return {baselineInput,candidateInput,baseline:baselineResult,candidate:candidateResult,comparisonDisposition,evidenceDiagnostics,
      ...(comparisonDisposition==='evaluated' ? comparison : {
        finding:'Unresolved comparison',transitions:comparison.transitions.map(transition=>({...transition,transition:'Incomparable'}))
      })};

    function evaluate(side:Side,label:'baseline'|'candidate') {
      const found = new Map<string, Map<string, ReturnType<typeof evaluateObligation>>>();
      const applicableCases=new Map<string,string[]>();
      for(const item of comparisonDisposition === 'evaluated' ? side.cases : []) {
        const coordinate={side:label,scenario:item.scenario,repetition:item.repetition};
        let readback:TrustedExternalReadback|undefined;
        try { readback=collector?.(side,item); } catch {
          evidenceDiagnostics.push({...coordinate,field:'readback',code:'collector-error',message:'The collector did not return a usable readback.',
            mayContinue:true,affectsCompleteness:true});
          continue;
        }
        if(!authoritativeExternalCaseMatches(project,action,side,item,scenario.retryWindowMs,readback)) {
          evidenceDiagnostics.push({...coordinate,field:'readback',code:readback?'readback-binding-mismatch':'missing-readback',
            message:readback?'Readback scope, intent, or terminal timing does not match the reviewed case.':'No authorized readback is available for this case.',
            mayContinue:true,affectsCompleteness:true});
          continue;
        }
        const byObligation = new Map<string, ReturnType<typeof evaluateObligation>>();
        const boundary = BigInt(readback.completedNs);
        const cutoff = BigInt(item.cutoffNs);
        const reviewedEffects=new Set(obligations.map(entry=>entry.output.effect));
        const recordedExclusions=new Set<string>();
        const unidentifiable=readback.reads.some(read=>!read || typeof read.effect!=='string'||!idPattern.test(read.effect));
        readback.reads.forEach((read,index)=>{
          if (read && reviewedEffects.has(read.effect)) return;
          evidenceDiagnostics.push({...coordinate,index,field:'effect',code:'unbound-read-effect',
            message:'The read does not identify a reviewed effect.',mayContinue:true,
            affectsCompleteness:!read||typeof read.effect!=='string'||!idPattern.test(read.effect)});
        });
        for(const {id,predicate,output:{effect}} of obligations) {
          const scope = {application:project, run:caseKey(item), revision:side.revision, effect,
            request:item.logicalRequest, owner:readback.intent.owner, collector:side.adapter};
          const scoped = readback.reads.flatMap((read,index)=>read?.effect===effect ? [{read,index}] : []);
          const observations: Observation[] = scoped.map(({read})=>({...scope,kind:'records',count:read.count,
            complete:read.complete,terminal:true,observedAt:validTime(read.observedNs)?BigInt(read.observedNs):NaN,
            records:Array.isArray(read.records)&&read.records.every(id=>typeof id==='string'&&idPattern.test(id)) ?
              read.records.map(id=>({id,identifiers:read.recordIdentifiers && Object.hasOwn(read.recordIdentifiers,id) ?
                read.recordIdentifiers[id] : undefined})) : undefined}));
          const result=evaluateObligation(predicate,{...scope,boundary,cutoff},observations,readback.conditions);
          const excludedObservations=result.excludedObservations.map(entry=>({...entry,index:scoped[entry.index].index}));
          for (const entry of excludedObservations) {
            const key=entry.index+':'+entry.code;
            if (recordedExclusions.has(key)) continue;
            recordedExclusions.add(key);
            evidenceDiagnostics.push({...coordinate,...entry});
          }
          byObligation.set(id,unidentifiable && result.applicability==='applicable'?
            {...result,status:'Unresolved',reason:'A read did not identify its effect',witnesses:[],excludedObservations}:
            {...result,excludedObservations});
        }
        found.set(caseKey(item),byObligation);
      }
      const clauses=obligations.map(({id,output,predicate})=>{
        const guarded=predicate.kind==='conditional'||predicate.kind==='required-effect';
        const cases=scenario.requiredCases.map(c=>{
          const observation=found.get(caseKey(c))?.get(id);
          const applicability=observation?.applicability ?? (guarded?'applicability-unresolved':'applicable');
          return {c,observation,applicability};
        });
        const applicable=cases.filter(c=>c.applicability==='applicable');
        const notApplicable=cases.filter(c=>c.applicability==='not-applicable').length;
        const applicabilityUnresolved=cases.length-applicable.length-notApplicable;
        const decisive=applicable.filter(c=>c.observation && c.observation.status!=='Unresolved').length;
        if (guarded) applicableCases.set(id,applicable.map(({c})=>caseKey(c)).sort());
        const applicability:Applicability=applicable.length?'applicable':applicabilityUnresolved?'applicability-unresolved':'not-applicable';
        const witnesses=applicable.flatMap(({c,observation})=>observation?.status==='Refuted' ?
          [{...c,count:observation.lowerBound ?? observation.witnesses.length,records:observation.witnesses}] : []);
        const status=witnesses.length?'Refuted':decisive>0&&decisive===applicable.length&&!applicabilityUnresolved?
          'Supported in tested cases':'Unresolved';
        return {...output,status,applicability,coverage:{applicable:applicable.length,notApplicable,applicabilityUnresolved,decisive},
          tested:decisive,required:scenario.requiredCases.length,witnesses};
      });
      const active=clauses.filter(c=>c.applicability!=='not-applicable');
      const status=clauses.some(c=>c.status==='Refuted')?'Refuted':
        active.length&&active.every(c=>c.status==='Supported in tested cases')?'Supported in tested cases':'Unresolved';
      const applicability:Applicability=clauses.some(c=>c.applicability==='applicable')?'applicable':
        active.length?'applicability-unresolved':'not-applicable';
      const diagnostics:CaseDiagnostic[]=scenario.requiredCases.flatMap(c=>obligations.flatMap(({id})=>{
        const observation=found.get(caseKey(c))?.get(id);
        if (!observation) return [];
        const {witnesses:_,...diagnostic}=observation;
        return [{id,...c,...diagnostic}];
      }));
      return {revision:side.revision,sourceDigest:side.sourceDigest,configDigest:side.configDigest,adapter:side.adapter,
        status,applicability,clauses,diagnostics,applicableCases};
    }
  }
}

