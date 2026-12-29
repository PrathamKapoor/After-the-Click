import type { Claim, Manifest, Schedule } from './contracts.ts';
import type { RunEvidence } from './fixture.ts';
import { compareObligations, evaluateManaged, unresolved } from './evaluate-managed.ts';

export type ReplaySide = {manifest:Manifest;run:RunEvidence;attempts:{attempt:number;status:number;message?:string}[]};
export type LibraryReplay = {
  schema:'atc.library.replay/1'; capturedAt:string; mode:string; collector:string;
  sourceFiles:{file:string;sha256:string}[]; claim:Claim; cases:{schedule:Schedule;sides:ReplaySide[]}[];digest:string;
};
export type ReplayReadback = 'ready'|'investigate'|'withheld';

export function replayLibrary(sample:LibraryReplay, schedule:Schedule, effects:readonly string[], maximum:number,
  mode:ReplayReadback, budget:number) {
  const selected=sample.cases.find(item=>item.schedule===schedule);
  if(!selected||!effects.length||!Number.isInteger(maximum)||maximum<0||maximum>2||
    !Number.isInteger(budget)||budget<0||budget>4)throw new Error('Unsupported replay scope');
  const clauses=sample.claim.clauses.filter(clause=>effects.includes(clause.effect)).map(clause=>clause.effect==='pickup'?
    {...clause,value:maximum,text:['no pickup notices','at most one pickup notice','at most two pickup notices'][maximum]}:clause);
  if(clauses.length!==effects.length)throw new Error('Unsupported reviewed mapping');
  const claim={...sample.claim,clauses,requiredSchedules:[schedule]};
  const available=new Set(mode==='ready'?effects:[]);
  function findings(){
    return selected!.sides.map(({manifest,run,attempts})=>{
      const reads=run.readEffects.filter(effect=>available.has(effect));
      const observations={...run,readEffects:reads,records:run.records.filter(record=>available.has(record.effect)),
        ledgerReads:run.ledgerReads.filter(read=>available.has(read.effect))};
      return {build:manifest.build,attempts,records:observations.records,
        clauses:evaluateManaged(claim,manifest,[observations],1,run.inputKey!).clauses};
    });
  }
  let releases=findings();
  let remaining=budget;
  const actions=[];
  let stop='The selected clauses have decisive evidence.';
  for(const clause of clauses){
    if(!releases.some(side=>side.clauses.some(item=>item.effect===clause.effect&&item.status===unresolved)))continue;
    if(mode!=='investigate'){
      stop='No authorized readback is available for the unresolved scope.';
      break;
    }
    const cost=2;
    if(remaining<cost){
      stop='Remaining budget cannot fund a terminal readback.';
      break;
    }
    available.add(clause.effect);
    remaining-=cost;
    releases=findings();
    const revised=releases.map(side=>side.clauses.find(item=>item.effect===clause.effect)?.status);
    actions.push({effect:clause.effect,check:'Read terminal records in both releases',cost,
      observed:releases.map(side=>side.records.filter(record=>record.effect===clause.effect).length),revised,remaining});
    if(revised.includes(unresolved)){
      stop='The recorded readback did not resolve the selected clause.';
      break;
    }
  }
  const [before,after]=releases.map(side=>side.clauses.map(clause=>({id:clause.effect,status:clause.status,
    version:claim.revision,applicability:clause.applicability})));
  return {releases,clauses,comparison:compareObligations(before,after),remaining,actions,stop};
}
