import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InputError, schedules } from '../contracts.ts';
import { evaluate, compareObligations } from '../evaluate.ts';
import { bindRuntimeEvidence, compareRuntimeEvidence } from '../evidence-bridge.ts';
import type { ReviewedEvidenceClaim, TrustedCaseReadback } from '../evidence-bridge.ts';
import type { analyseProject, confirmManifest } from '../source-analysis.ts';
import type { RunEvidence } from '../fixture.ts';
import { LibraryReservation } from './lending.ts';
import { libraryClaim, libraryManifests } from './workflow.ts';

const effectLabels = new Map([
  ['reservation','sql:write:reservations'],
  ['pickup','sql:write:pickup_queue']
]);
const nanos = (value: number) => (BigInt(value)*1_000_000n).toString();
function observedTrace(run: RunEvidence) {
  const traceId = randomBytes(16).toString('hex');
  const ids = new Map(run.trace.map(event=>[event.id,event.sequence.toString(16).padStart(16,'0')]));
  return { resourceSpans:[{ scopeSpans:[{ scope:{name:'after-the-click.library-fixture'},spans:run.trace.map(event=>({
    traceId, spanId:ids.get(event.id)!, ...(event.parent ? {parentSpanId:ids.get(event.parent)} : {}),
    name:effectLabels.has(event.component) ? 'effect.'+event.component : 'fixture.'+event.component,
    startTimeUnixNano:nanos(event.at),endTimeUnixNano:nanos(event.observedAt),status:{code:1}
  })) }] }] };
}

export function transferLibrary(report: ReturnType<typeof analyseProject>, manifest: ReturnType<typeof confirmManifest>) {
  if (report.sourceDigest!==manifest.sourceDigest) throw new InputError('manifest','analysis revision changed',409);
  const mapped = [...effectLabels].map(([effect,label])=>{
    const nodes = report.effects.filter(node=>node.label===label && manifest.nodes.some(approved=>approved.id===node.id));
    if (nodes.length!==1) throw new InputError('mapping','review both uniquely identified library writes',409);
    return {effect,node:nodes[0].id,spanName:'effect.'+effect,source:nodes[0].source};
  });
  const claim: ReviewedEvidenceClaim = {schemaVersion:1,status:'CONFIRMED',project:'library-runtime',
    id:libraryClaim.id,revision:libraryClaim.revision,requiredCases:[...schedules],attempts:2,
    clauses:libraryClaim.clauses.map(({effect,operator,value})=>({effect,operator,value}))};
  const directory = mkdtempSync(join(tmpdir(),'after-click-transfer-'));
  const readbacks = new Map<string,TrustedCaseReadback>();
  try {
    const releases = libraryManifests.map(build=>{
      const runs: RunEvidence[] = [];
      const inputs = schedules.map(schedule=>{
        let tick=Date.now();
        const reservation = new LibraryReservation(directory,build,schedule,()=>++tick);
        const key = randomUUID();
        reservation.submit('demo-book',key);
        reservation.submit('demo-book',key);
        const run = reservation.evidence();
        runs.push(run);
        const logicalRequest = build.build+'-'+schedule;
        const terminal = run.trace.filter(event=>['Attempt committed','Attempt stopped before writes'].includes(event.operation));
        const scope = {project:claim.project,role:'engineer' as const,sourceDigest:manifest.sourceDigest,configDigest:build.configDigest};
        readbacks.set(logicalRequest,{...scope,caseId:schedule,logicalRequest,
          terminalAttempts:terminal.map(event=>event.attempt),finalisedNs:nanos(Math.max(...terminal.map(event=>event.observedAt))),
          reads:run.ledgerReads.map((read,index)=>({
            effect:read.effect,authority:'trusted-ledger' as const,ref:build.build+'-'+schedule+'-read-'+(index+1),
            count:read.count,observedNs:nanos(read.observedAt),complete:read.complete
          }))
        });
        return {id:schedule,logicalRequest,cutoffNs:nanos(run.cutoff),trace:observedTrace(run),
          attemptBySpan:Object.fromEntries(run.trace.map((event,index)=>['span-'+(index+1),event.attempt]))};
      });
      const scope = {project:claim.project,role:'engineer' as const,sourceDigest:manifest.sourceDigest,configDigest:build.configDigest};
      const bound = bindRuntimeEvidence({...scope,manifest,claim,cases:inputs,
        mapping:{...scope,schemaVersion:1,effects:mapped.map(({effect,node,spanName})=>({effect,node,spanName}))}});
      return {build, runs, bound, sample:inputs[0].trace, verdict:evaluate(libraryClaim,build,runs,1)};
    });
    const [baseline,candidate] = releases;
    const sourceOnly = compareRuntimeEvidence(baseline.bound,candidate.bound,claim);
    const withReadback = compareRuntimeEvidence(baseline.bound,candidate.bound,claim,(_,item)=>readbacks.get(item.logicalRequest));
    const comparison = compareObligations(baseline.verdict.clauses.map(c=>({id:c.effect,version:libraryClaim.revision,status:c.status})),
      candidate.verdict.clauses.map(c=>({id:c.effect,version:libraryClaim.revision,status:c.status})));
    const {finding, transitions} = comparison;
    if (finding!==withReadback.finding || transitions.some((item,index)=>item.transition!==withReadback.transitions[index]?.transition))
      throw new Error('Transfer readback differs from evaluator');
    return {
      schemaVersion:1,authority:'bundled-fixture',finding,transitions,sourceOnly:sourceOnly.finding,
      guide:libraryClaim.guide,revision:libraryClaim.revision,passage:libraryClaim.text,
      mapped:mapped.map(({effect,node,source})=>({effect,node,source})),
      baseline:{build:baseline.build.build,status:baseline.verdict.status,cases:baseline.runs.map(({schedule,counts,delivery})=>({schedule,counts,delivery}))},
      candidate:{build:candidate.build.build,status:candidate.verdict.status,cases:candidate.runs.map(({schedule,counts,delivery})=>({schedule,counts,delivery}))},
      clauses:withReadback.candidate.clauses.map(clause=>({...clause,text:libraryClaim.clauses.find(item=>item.effect===clause.effect)!.text})),
      sampleOtlp:candidate.sample,
      evidence:'Confirmed source mapping plus complete terminal SQLite readback'
    };
  } finally {
    for (const file of readdirSync(directory)) {
      if (/^library-[a-f0-9-]{36}\.sqlite(?:-(?:journal|shm|wal))?$/.test(file)) unlinkSync(join(directory,file));
    }
    rmdirSync(directory);
  }
}
