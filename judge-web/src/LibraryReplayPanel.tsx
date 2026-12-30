import {useEffect,useState} from 'react';
import capture from '../../fixtures/library-runtime/recorded-replay-v1.json';
import {judgeDigest} from '../../src/judge-contract.ts';
import {replayLibrary,type LibraryReplay,type ReplayReadback} from '../../src/library-replay.ts';
import {tone,type Schedule} from './types';

const sample=capture as LibraryReplay;
const scopes={both:['reservation','pickup'],reservation:['reservation'],pickup:['pickup']};
const choices:Record<Schedule,string>={saved:'Saved, response lost',closed:'Stopped before write',late_save:'Delayed commit',late_stop:'Delayed stop'};

export default function LibraryReplayPanel(){
 const [ready,setReady]=useState<'checking'|'ready'|'invalid'>('checking');
 const [schedule,setSchedule]=useState<Schedule>('saved');
 const [scope,setScope]=useState<keyof typeof scopes>('both');
 const [maximum,setMaximum]=useState(1);
 const [mode,setMode]=useState<ReplayReadback>('investigate');
 const [budget,setBudget]=useState(4);
 const [result,setResult]=useState<ReturnType<typeof replayLibrary>|null>(null);
 useEffect(()=>{let active=true;const {digest,...body}=sample;
  void judgeDigest(body).then(actual=>{if(active)setReady(actual===digest?'ready':'invalid')},()=>{if(active)setReady('invalid')});
  return()=>{active=false};
 },[]);
 return <section className="section-block" id="library-replay" aria-labelledby="library-heading">
  <header className="section-heading"><div><div className="overline">Recorded library replay</div><h2 id="library-heading">One reservation. Two pickup notices.</h2></div>
   <p>Run the evaluator again on a recorded internal fixture captured over loopback HTTP and checked against separate SQLite queries. Pickup delivery remains unknown.</p></header>
  <div className="workbench-shell">
   <div className="workbench-top"><span>Recorded replay · internal fixture</span><span>Not a live execution · loopback SQLite snapshot</span></div>
   <form className="control-panel" onSubmit={event=>{event.preventDefault();if(ready==='ready')setResult(replayLibrary(sample,schedule,scopes[scope],maximum,mode,budget))}}>
    <div className="control-grid">
     <label><span>Library schedule</span><select value={schedule} onChange={event=>{setSchedule(event.target.value as Schedule);setResult(null)}}>{Object.entries(choices).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
     <label><span>Library reviewed scope</span><select value={scope} onChange={event=>{setScope(event.target.value as keyof typeof scopes);setResult(null)}}><option value="both">Both promises</option><option value="reservation">Reservation only</option><option value="pickup">Pickup notice only</option></select></label>
     <label><span>Pickup notice maximum</span><select value={maximum} disabled={scope==='reservation'} onChange={event=>{setMaximum(Number(event.target.value));setResult(null)}}>{[0,1,2].map(value=><option key={value}>{value}</option>)}</select></label>
     <label><span>Library readback</span><select value={mode} onChange={event=>{setMode(event.target.value as ReplayReadback);setResult(null)}}><option value="investigate">Inspect within budget</option><option value="ready">Readback already present</option><option value="withheld">Withhold all readback</option></select></label>
     <label><span>Library read budget</span><select value={budget} disabled={mode!=='investigate'} onChange={event=>{setBudget(Number(event.target.value));setResult(null)}}>{[0,1,2,4].map(value=><option key={value}>{value}</option>)}</select></label>
    </div>
    <button className="run-button" type="submit" disabled={ready!=='ready'}>{ready==='checking'?'Checking snapshot…':'Evaluate recorded library run'}</button>
   </form>
   {ready==='invalid'&&<p role="alert" className="error-message">Recorded library evidence failed the snapshot integrity check.</p>}
   {result&&<div className={'outcome '+tone(result.comparison.finding)} role="region" aria-label="Library replay result" aria-live="polite">
    <div className="outcome-header"><h3>{result.comparison.finding}</h3><span className={'chip '+tone(result.comparison.finding)}><span aria-hidden="true" className="chip-dot"/>Recorded replay</span></div>
    {maximum!==1&&scope!=='reservation'&&<p>What-if review. The original capture used a maximum of one pickup notice.</p>}
    <p>{result.stop} Budget remaining {result.remaining}.</p>
    {result.actions.length>0&&<ol>{result.actions.map(action=><li key={action.effect}>{action.check} for {action.effect}. Cost {action.cost}. Observed {action.observed.join(' vs ')}. {action.revised.join(' / ')}.</li>)}</ol>}
    <div className="witness-pair">{result.releases.map(side=><article key={side.build} className="witness-side"><h4>{side.build}</h4><p>HTTP {side.attempts.map(item=>item.status).join(' → ')}</p>
     <ul>{side.clauses.map(clause=><li key={clause.effect}>{clause.text} · {clause.status}</li>)}</ul>
     {side.records.length>0&&<ul>{side.records.map(record=><li key={record.id}><code>{record.id}</code> · attempt {record.attempt}</li>)}</ul>}
    </article>)}</div>
   </div>}
   <details className="provenance"><summary>Capture provenance and limits</summary><p>{sample.capturedAt} · {sample.collector}</p><p>Record identifiers are aliases. The receipt identifies this captured snapshot.</p><code>{sample.digest}</code></details>
  </div>
 </section>;
}
