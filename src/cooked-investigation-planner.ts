import type { ReviewedObligation } from './guidance-review.ts';
import type { Predicate } from './obligations.ts';

export const cookedCheckIds = ['retry-scope','native-fault-boundary','ticket-existence','ticket-records','held-credits','terminal-records'] as const;
export type CookedCheckId = typeof cookedCheckIds[number];
export type CookedInvestigationScenario = 'saved-response-lost'|'native-503-prewrite';
type SettledStatus = 'Supported in tested cases'|'Refuted';
export type InvestigationOutcome = {id:string;effect:string;status:SettledStatus|'Unresolved'};
export type InvestigationCheckResult = {id:CookedCheckId;available:boolean;summary:string;conflict?:boolean};
export type InvestigationTool = {id:CookedCheckId;cost:number};
type Release = 'baseline'|'candidate';
type Possibility = {side:Release;id:string;effect:string;possibleStatuses:SettledStatus[]};
type StopCode = 'resolved'|'cancelled'|'conflict'|'budget'|'evidence-unavailable'|'insufficient-evidence';
type Plan = {possibilities:Possibility[]} & ({next:InvestigationTool & {reason:string};stop?:never} |
  {next?:never;stop:{code:StopCode;reason:string}});
type PlannerInput = {obligations:readonly ReviewedObligation[];
  outcomes:Record<Release,readonly InvestigationOutcome[]>;checks:readonly InvestigationCheckResult[];
  tools:readonly InvestigationTool[];remainingBudget:number;cancelled?:boolean;scenario?:CookedInvestigationScenario};
type Proof = {predicate:Predicate;missing?:never}|{predicate?:never;missing:string};

const releases = ['baseline','candidate'] as const;
const possibleStatuses:readonly SettledStatus[] = ['Supported in tested cases','Refuted'];
const supportedIdentifiers = new Set(['owner','requestKey','ticketId']);
const toolReasons:Record<CookedCheckId,string> = {
  'retry-scope':'Check whether the saved response was withheld and the retry matches the original owner, request, payload and time window.',
  'native-fault-boundary':'Verify the native prewrite failure with independent readback at the fault boundary and a correlated retry.',
  'ticket-existence':'Look for a scoped ticket witness that could settle an existence or one-record threshold.',
  'ticket-records':'Count distinct correlated ticket records and inspect their known business identifiers for a decisive witness.',
  'held-credits':'Read the held credits derived from the scoped tickets to establish a lower bound.',
  'terminal-records':'Check completeness and scoped record identities for exact counts, upper bounds or unique records.'
};

function proofFor(obligation:ReviewedObligation,scenario:CookedInvestigationScenario):Proof {
  if (!['ticket','held'].includes(obligation.effect) || !obligation.evidenceRequirements.length ||
      obligation.evidenceRequirements.some(requirement=>requirement!=='cooked-sqlite-v1')) {
    return {missing:`the authorized Cooked collector required by ${obligation.id}`};
  }
  const kind=obligation.predicate;
  let predicate=obligation.predicateSpec;
  if (!predicate && (kind==='eq' || kind==='lte' || kind==='gte')) predicate={kind,value:obligation.value};
  if (!predicate && (kind==='exists' || kind==='absent')) predicate={kind};
  if (!predicate) return {missing:`the typed predicate required by ${obligation.id}`};

  while ('then' in predicate) {
    if (predicate.condition!==scenario) return {missing:`runtime evidence for the ${predicate.condition} trigger`};
    predicate=predicate.then;
  }
  if (predicate.kind==='unique' && !supportedIdentifiers.has(predicate.businessIdentifier)) {
    return {missing:`correlated records carrying ${predicate.businessIdentifier}`};
  }
  return {predicate};
}

function singleWitnessDiscriminates(predicate:Predicate) {
  return predicate.kind==='exists' || predicate.kind==='absent' || (predicate.kind==='gte' && predicate.value<=1) ||
    ((predicate.kind==='eq' || predicate.kind==='lte') && predicate.value===0);
}

function discriminates(id:CookedCheckId,effect:string,predicate:Predicate):boolean {
  if (id==='terminal-records') return true;
  if (effect==='held') return id==='held-credits';
  return id==='ticket-records' || (id==='ticket-existence' && singleWitnessDiscriminates(predicate));
}

function supportsStatus(id:CookedCheckId,effect:string,predicate:Predicate,status:SettledStatus) {
  if (!discriminates(id,effect,predicate)) return false;
  if (id==='terminal-records') return true;
  // A partial read can support a minimum or refute a maximum or uniqueness.
  return status===(predicate.kind==='exists' || predicate.kind==='gte' ? 'Supported in tested cases' : 'Refuted');
}

/** Choose one authorized read-only step from the current verified obligation outcomes. */
export function planCookedInvestigation(input:PlannerInput):Plan {
  const scenario=input.scenario ?? 'saved-response-lost';
  const native=scenario==='native-503-prewrite';
  const gateId=native ? 'native-fault-boundary' : 'retry-scope';
  const checked=new Map(input.checks.map(check=>[check.id,check]));
  const gate=checked.get(gateId);
  const gateIndex=input.checks.findIndex(check=>check.id===gateId);
  const gateConflict=gate && input.checks.some(check=>check.id===gateId && (check.conflict || check.available!==gate.available));
  const scopedChecks=gate?.available && !gateConflict ? input.checks.slice(gateIndex+1) : [];
  const scopedReads=scopedChecks.filter(check=>check.available && !check.conflict);
  const proofs=new Map(input.obligations.map(obligation=>[obligation.id,proofFor(obligation,scenario)]));
  let outcomeConflict=false;
  const possibilities:Possibility[] = releases.flatMap(side=>input.obligations.map(({id,effect})=>{
    const predicate=proofs.get(id)?.predicate;
    const statuses=new Set(input.outcomes[side].flatMap(item => item.id===id && item.effect===effect &&
      (item.status==='Supported in tested cases' || item.status==='Refuted') ? [item.status] : []));
    if (statuses.size>1 && predicate && scopedChecks.some(check=>check.available && discriminates(check.id,effect,predicate))) {
      outcomeConflict=true;
    }
    const status=statuses.size===1 ? [...statuses][0] : undefined;
    return {side,id,effect,possibleStatuses:status && predicate &&
      scopedReads.some(check=>supportsStatus(check.id,effect,predicate,status)) ? [status] : [...possibleStatuses]};
  }));
  const stop=(code:StopCode,reason:string):Plan=>({possibilities,stop:{code,reason}});
  const next=(tool:InvestigationTool):Plan=>({possibilities,next:{...tool,reason:toolReasons[tool.id]}});

  if (input.cancelled) return stop('cancelled','The investigation was cancelled.');
  if (gateConflict || outcomeConflict || scopedChecks.some(check=>check.conflict)) {
    return stop('conflict','Authoritative observations conflict. Resolve the conflicting records before continuing.');
  }
  if (!possibilities.length) return stop('insufficient-evidence','A reviewed Cooked obligation is required.');
  const unresolved=possibilities.filter(item=>item.possibleStatuses.length>1);
  if (!unresolved.length) return stop('resolved','Authoritative evidence has settled each reviewed obligation for both releases.');

  const tools=input.tools.filter(tool=>!checked.has(tool.id) && Number.isSafeInteger(tool.cost) && tool.cost>=0);
  const missing=[...new Set(unresolved.flatMap(item=>{
    const detail=proofs.get(item.id)?.missing;
    return detail ? [detail] : [];
  }))];
  const targets=unresolved.flatMap(item=>{
    const predicate=proofs.get(item.id)?.predicate;
    return predicate ? [{effect:item.effect,predicate}] : [];
  });
  if (!targets.length) return stop('insufficient-evidence',`The open obligations require ${missing.join(' and ')}.`);
  if (!Number.isSafeInteger(input.remainingBudget) || input.remainingBudget<0) {
    return stop('budget','A nonnegative whole remaining budget is required.');
  }

  if (!gate) {
    const tool=tools.find(tool=>tool.id===gateId);
    if (!tool) return stop('evidence-unavailable',native ? 'An authorized check of the native prewrite fault boundary is required.' :
      'An authorized check of the saved response and same-request retry is required.');
    const label=native ? 'native fault-boundary' : 'saved-response retry';
    if (tool.cost>input.remainingBudget) return stop('budget',`The ${label} check costs ${tool.cost} and exceeds the remaining budget.`);
    return next(tool);
  }
  if (!gate.available) return stop('evidence-unavailable',native ?
    'An authorized native prewrite fault-boundary observation is required before inspecting terminal records.' :
    'A trusted saved-response and retry match is required before inspecting terminal records.');
  if (scopedReads.some(check=>check.id==='terminal-records')) {
    const open=[...new Set(unresolved.map(item=>`${item.side} ${item.id}`))];
    return stop('insufficient-evidence',`The available terminal records leave reviewed obligations unresolved for ${open.join(', ')}.`+
      (missing.length ? ` Further evaluation requires ${missing.join(' and ')}.` : ''));
  }

  const existenceChecked=scopedReads.some(check=>check.id==='ticket-existence');
  const recordsChecked=scopedReads.some(check=>check.id==='ticket-records');
  const covers=(id:CookedCheckId,target:typeof targets[number])=>discriminates(id,target.effect,target.predicate) &&
    !(id==='ticket-existence' && recordsChecked) &&
    !(id==='ticket-records' && existenceChecked && singleWitnessDiscriminates(target.predicate));
  const candidates=tools
    .map(tool=>({tool,coverage:targets.filter(target=>covers(tool.id,target)).length*(tool.id==='terminal-records' ? 2 : 1)}))
    .filter(choice=>choice.coverage>0)
    .sort((a,b)=>Number(a.tool.cost!==0)-Number(b.tool.cost!==0) ||
      b.coverage/Math.max(b.tool.cost,1)-a.coverage/Math.max(a.tool.cost,1) || a.tool.cost-b.tool.cost || a.tool.id.localeCompare(b.tool.id));
  const affordable=candidates.find(choice=>choice.tool.cost<=input.remainingBudget);
  if (affordable) {
    const terminal=candidates.find(({tool})=>tool.id==='terminal-records' && tool.cost<=input.remainingBudget)?.tool;
    if (terminal && affordable.tool.id!=='terminal-records') {
      const partialCost=[...new Set(targets.map(target=>target.effect))].reduce((cost,effect)=>{
        const effectTargets=targets.filter(target=>target.effect===effect);
        return cost+Math.min(...candidates.filter(({tool})=>tool.id!=='terminal-records' &&
          effectTargets.every(target=>covers(tool.id,target))).map(({tool})=>tool.cost));
      },0);
      // A speculative read should leave a complete read affordable. Prefer the complete read
      // when a pass over the open effects costs at least as much as the complete read itself.
      if (terminal.cost>input.remainingBudget-affordable.tool.cost || terminal.cost<=partialCost) return next(terminal);
    }
    return next(affordable.tool);
  }
  if (candidates.length) return stop('budget','The remaining budget cannot cover an authorized check that could settle an open obligation.');
  const openEffects=[...new Set(targets.map(target=>target.effect==='ticket' ? 'pickup tickets' : 'held credits'))];
  return stop('evidence-unavailable',`An authorized read with sufficient scope and completeness is still needed for ${openEffects.join(' and ')}.`);
}
