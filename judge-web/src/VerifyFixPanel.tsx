import {useEffect,useRef,useState} from 'react';

interface Preflight {
  snapshot: { id:string; digest:string };
  scenario:string;
  binding:string;
}
interface Attempt {
  candidateRunId:string;
  candidateSnapshotId:string;
  status:string;
  recorded?:{outcome:string;recordedAt:string;baseline:{observationIds:string[]};candidate?:{observationIds:string[]}};
}
const outcomes:Record<string,string> = {
  'repaired-in-tested-scope':'Repaired in the tested scope',
  'still-violated':'The candidate still violates the reviewed rule',
  'stale':'The original or candidate evidence is no longer current',
  'drift':'The recorded execution scope differs',
  'unresolved':'Available evidence was insufficient',
  'cancelled':'Verification cancelled',
  'failed':'Verification execution failed',
  'running':'Investigation ready to advance',
  'awaiting_runner':'Waiting for the authorized runner',
  'awaiting-record':'Investigation ended. Record its evidence comparison.'
};
async function read<T>(url:string,signal:AbortSignal,body?:object):Promise<T> {
  const res=await fetch(url,{signal,cache:'no-store',...(body?{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
  }:{})});
  const data=await res.json();
  if (!res.ok) throw new Error(data.message??'Repair verification is unavailable.');
  return data as T;
}

export default function VerifyFixPanel({project,run,canWrite,onOpenRun}:{
  project:string;run:string;canWrite:boolean;onOpenRun:(id:string)=>void;
}) {
  const url='/api/workspace/projects/'+encodeURIComponent(project)+'/investigation-runs/'+encodeURIComponent(run)+'/verify-fix';
  const [preflight,setPreflight]=useState<Preflight>();
  const [attempts,setAttempts]=useState<Attempt[]>([]);
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  const requestScope=useRef<AbortController|null>(null);
  useEffect(()=>{
    const list=new AbortController();
    void read<{verifications:Attempt[]}>(url,list.signal).then(data=>setAttempts(data.verifications)).catch(error=>{
      if(!list.signal.aborted)setProblem(error.message);
    });
    return ()=>list.abort();
  },[url]);
  useEffect(()=>{
    const scope=new AbortController();
    requestScope.current=scope;
    return ()=>scope.abort();
  },[url]);
  async function action(kind:'preflight'|'start'|'advance',attempt?:Attempt) {
    const scope=requestScope.current;
    if(busy||!scope||scope.signal.aborted) return;
    setBusy(true);setProblem('');
    try {
      if(kind==='preflight'){
        setPreflight(undefined);
        setPreflight(await read<Preflight>(url+'?preflight=1',scope.signal));
      } else {
        const snapshot=attempt?.candidateSnapshotId??preflight?.snapshot.id;
        if (!snapshot) return;
        const value=await read<Attempt>(url,scope.signal,{action:kind,snapshot,binding:preflight?.binding});
        setAttempts(current=>[value,...current.filter(item=>item.candidateSnapshotId!==value.candidateSnapshotId)]);
        if(kind==='start')setPreflight(undefined);
      }
    } catch(error) {
      if(!scope.signal.aborted)setProblem(error instanceof Error?error.message:'Repair verification is unavailable.');
    } finally { if(!scope.signal.aborted)setBusy(false); }
  }
  return (
    <section className="verify-fix-card" aria-label="Verify a repair" aria-busy={busy}>
      <h3>Verify a repair</h3>
      <p>Check an approved candidate revision against the original contradiction and evidence scope.</p>
      {canWrite && <button type="button" className="secondary-button" disabled={busy} onClick={()=>void action('preflight')}>Check candidate prerequisites</button>}
      {busy && <p role="status">Checking verification state…</p>}
      {problem && <p role="alert">{problem}</p>}
      {preflight && <div>
        <p>Candidate <code>{preflight.snapshot.digest.slice(0,12)}</code> · Scenario {preflight.scenario}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={()=>void action('start')}>Start repair investigation</button>
      </div>}
      {attempts.map(attempt=><article key={attempt.candidateRunId}>
        <h4>{outcomes[attempt.status]??attempt.status}</h4>
        {attempt.recorded&&<p>Recorded {attempt.recorded.outcome} · {attempt.recorded.baseline.observationIds.length} original and {attempt.recorded.candidate?.observationIds.length??0} candidate observations.</p>}
        <button type="button" className="text-button" onClick={()=>onOpenRun(attempt.candidateRunId)}>Open candidate investigation</button>
        {attempt.recorded&&<p><a href={url.replace(/verify-fix$/,"report?redacted=1")} download>Share original summary</a> · <a href={url.replace(encodeURIComponent(run)+"/verify-fix",encodeURIComponent(attempt.candidateRunId)+"/report?redacted=1")} download>Share candidate summary</a></p>}
        {canWrite&&!attempt.recorded&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>void action('advance',attempt)}>Advance or check result</button>}
      </article>)}
    </section>
  );
}
