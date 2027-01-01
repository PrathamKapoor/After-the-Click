import {lazy,Suspense,useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import { createJudgeRequest, judgeEffects, type JudgeContext, type JudgeRequest } from '../../src/judge-contract.ts';
import { validateJudgeResponse } from '../../src/judge-response.ts';
import Landing from './Landing';
import CookedJourney from './CookedJourney';
import { JudgeWitnessLanes } from './JudgeWitnessLanes';
import ShinyText from './components/ShinyText';
import { type Build, type Schedule, type Params, type Comparison, type Recorded, type Run, type Release, type Provenance, defaults, builds, schedules, sameParams, tone, formatTime, shortId } from './types';
import { authClient, fetchWorkspaceOverview, signInWithGoogle, type WorkspaceOverview } from './platform/authClient';
import WorkspacePanel from './WorkspacePanel';
import RemediationPanel from './RemediationPanel';
import ReleaseImpactPanel from './ReleaseImpactPanel';
import DeveloperExplorer from './DeveloperExplorer';

const LibraryReplayPanel=lazy(()=>import('./LibraryReplayPanel'));
const repo='https://github.com/PrathamKapoor/After-the-Click';
// Review branch destination for Build 65.2 (a branch name, never a self-referential commit SHA).
const reviewBranch='https://github.com/PrathamKapoor/After-the-Click/tree/review/openverse-build652';
const effectText=(effect:string)=>effect==='booking'?'Booking records':effect==='job'?'Confirmation jobs':effect;
function Chip({text}:{text:string}) {return <span className={'chip '+tone(text)}><span aria-hidden="true" className="chip-dot"/>{text}</span>}
function Icon({name,className=''}:{name:'arrow'|'left'|'right'|'close'|'download'|'info'|'target';className?:string}){
 const paths={arrow:<path d="M5 15 15 5M6 5h9v9"/>,left:<path d="m12 5-5 5 5 5"/>,right:<path d="m8 5 5 5-5 5"/>,close:<path d="m5 5 10 10M15 5 5 15"/>,download:<path d="M10 3v10m-4-4 4 4 4-4M4 14v3h12v-3"/>,info:<><circle cx="10" cy="10" r="7.5"/><path d="M10 9v5m0-8v.2"/></>,target:<><circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="4"/><circle cx="10" cy="10" r="1"/></>};
 return <svg className={'ui-icon '+className} aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}
function Arrow(){return <Icon name="arrow"/>}
function saveReport(data:Comparison,format:'json'|'markdown'='json'){
 const description=[ '# After the Click — Workshop comparison', '', 'Verdict: **'+data.comparison.finding+'**', '', 'Reviewed user-facing promise: '+data.guide.text, '', 'Reference: '+data.executed.baseline+' · Candidate: '+data.executed.candidate+' · '+schedules[data.executed.schedule], 'Trusted readback: '+(data.executed.withhold?'withheld':'available'), '', '| Reviewed obligation | Reference | Candidate | Change |', '| --- | --- | --- | --- |', ...data.comparison.transitions.map(t=>'| '+(data.guide.clauses.find(c=>c.effect===t.id)?.text??t.id)+' | '+t.baseline.status+' | '+t.candidate.status+' | '+t.transition+' |'), '', '| Observed durable effect (first repetition) | Reference | Candidate |','| --- | --- | --- |', ...data.executed.effects.map(e=>'| '+effectText(e)+' | '+(data.releases[0]?.counts?.[e]??'Unknown')+' | '+(data.releases[1]?.counts?.[e]??'Unknown')+' |'), '', 'Email delivery: '+data.delivery+'. A queued job is not proof of delivery.', 'Scope: controlled synthetic Workshop scenario; '+data.executed.repeats+' repetition(s). Not production verification or personal retry advice.', '', 'Execution receipt: '+(data.comparisonId??'Not supplied'), 'Source revision: '+(data.provenance?.sourceRevision??data.revision??'Not supplied'), 'Receipt digest: '+(data.evidence?.receiptDigest??'Not supplied'), '', 'Download the JSON report for full observed records, trace and receipt verification.' ].join('\n');
 const url=URL.createObjectURL(new Blob([format==='markdown'?description:JSON.stringify(data,null,2)],{type:format==='markdown'?'text/markdown':'application/json'}));const a=document.createElement('a');a.href=url;a.download='after-the-click-comparison.'+(format==='markdown'?'md':'json');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function Copy({value}:{value:string}){
 const [label,setLabel]=useState('Copy');
 const [announce,setAnnounce]=useState('');
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current)},[]);
 const update=(next:string,msg:string)=>{setLabel(next);setAnnounce(msg);if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>{setLabel('Copy');setAnnounce('')},2000)};
 return <><button type="button" className="text-button" aria-label={label+' identifier'} onClick={()=>{if(!navigator.clipboard){update('Unavailable','Clipboard unavailable');return}navigator.clipboard.writeText(value).then(()=>update('Copied','Identifier copied'),()=>update('Unavailable','Clipboard unavailable'))}}>{label}</button><span className="sr-only" role="status" aria-live="polite">{announce}</span></>
}
function ReleaseEvidence({release,side,effect,selectedRun,data}:{release:Release;side:string;effect:string;selectedRun:number;data:Comparison}){
 const run=release.result.runs[selectedRun];
 const clause=release.result.clauses.find(c=>c.effect===effect);
 if(!run)return <p>Run unavailable.</p>;
 const records=(run.records||[]).filter(r=>r.effect===effect);
 const witnessIds=new Set((clause?.recordWitnesses||[]).filter(w=>w.runId===run.id).flatMap(w=>w.records));
 const reads=(run.ledgerReads||[]).filter(r=>r.effect===effect);
 return <article className="witness-side">
 <div className="witness-title"><div><small>{side}</small><h4>{release.result.revision}</h4></div><Chip text={clause?.status??'Unresolved'}/></div>
 <div className="detail-line"><span>Run</span><code title={run.id}>{shortId(run.id)}</code><Copy value={run.id}/></div>
 {records.length?<ul className="record-list">{records.map(r=><li key={r.id} className={witnessIds.has(r.id)?'contradicted-record':''}><div><strong>{effectText(r.effect).replace(/s$/,'')}</strong><span>Attempt {r.attempt}{witnessIds.has(r.id)?' · counterexample':''}</span></div><code title={r.id}>{shortId(r.id)}</code><Copy value={r.id}/></li>)}</ul>:<p className="subtle-box">No trusted {effectText(effect).toLowerCase()} supplied for this run.</p>}
 {reads.length?reads.map((read,i)=><dl className="reads-list" key={i}><div><dt>Authority</dt><dd>{read.authority}</dd></div><div><dt>Observed count</dt><dd>{read.count}</dd></div><div><dt>Completeness</dt><dd>{read.complete?'Complete':'Partial'}</dd></div><div><dt>Observed time</dt><dd>{formatTime(read.observedAt)}</dd></div>{read.source&&<div><dt>Source</dt><dd><SourceLocation {...read.source} data={data}/></dd></div>}</dl>):<p className="micro">Ledger readback unavailable. An HTTP response alone does not establish durable state.</p>}
 </article>
}
function EvidenceDrawer({effect,data,onClose}:{effect:string;data:Comparison;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);const [index,setIndex]=useState(0);const count=Math.max(1,...data.releases.map(r=>r.result.runs.length));
 useEffect(()=>{const node=dialog.current;const previous=document.activeElement as HTMLElement|null;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close();if(previous?.isConnected)previous.focus()}},[]);
 return <dialog ref={dialog} className="evidence-dialog" aria-labelledby="evidence-heading" onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}><div className="drawer-content"><header className="drawer-head"><div><small className="overline">Durable evidence / {effect}</small><h3 id="evidence-heading">{data.guide.clauses.find(c=>c.effect===effect)?.text??effectText(effect)}</h3><p>Records attached to the executed comparison, not a permanent live database.</p></div><button type="button" className="icon-button" aria-label="Close evidence" autoFocus onClick={onClose}><Icon name="close"/></button></header>{count>1&&<label className="inline-label">Repetition <select value={index} onChange={e=>setIndex(Number(e.target.value))}>{Array.from({length:count},(_,i)=><option value={i} key={i}>{i+1}</option>)}</select></label>}<div className="witness-pair">{data.releases.map((r,i)=><ReleaseEvidence key={i} release={r} side={i?'Candidate':'Reference'} effect={effect} selectedRun={index} data={data}/>)}</div><p className="micro">Delivery is {data.delivery.toLowerCase()}. The record count establishes persistence only in the tested synthetic schedule.</p></div></dialog>
}
function SourceLocation({file,start,end,symbol,classification,data}:{file:string;start:number;end:number;symbol?:string;classification:string;data:Comparison}){
 const revision=data.provenance?.sourceRevision;
 const path=file.replaceAll('\\','/');
 const safe=/^[a-f0-9]{40}$/i.test(revision??'')&&data.provenance?.sourceRevisionOrigin==='vercel-git'&&!path.startsWith('/')&&!path.split('/').includes('..')&&Number.isInteger(start)&&start>0&&Number.isInteger(end)&&end>=start;
 const label=path+':'+start+'–'+end;
 return <span><strong>{classification}</strong> {safe?<a href={repo+'/blob/'+revision+'/'+path.split('/').map(encodeURIComponent).join('/')+'#L'+start+'-L'+end} target="_blank" rel="noreferrer">{label}</a>:<><code>{label}</code><Copy value={label}/></>} {symbol&&' · '+symbol}</span>
}
function PairedReplay({data,openEffect,stale}:{data:Comparison;openEffect:(effect:string)=>void;stale:boolean}){
 const [step,setStep]=useState(0);const [playing,setPlaying]=useState(false);const [runIndex,setRunIndex]=useState(0);const [filter,setFilter]=useState<'all'|'difference'|'records'|'source'|'unknown'|'retry'>('all');
 const releaseRuns=data.releases.map(r=>r.result.runs[runIndex]);const length=Math.max(1,...releaseRuns.map(r=>r?.trace?.length??0));
 const activeStep=Math.min(step,length-1);
 useEffect(()=>{if(!playing)return;const timer=setInterval(()=>setStep(s=>{if(s>=length-1){setPlaying(false);return s}return s+1}),800);return()=>clearInterval(timer)},[playing,length]);
 const divergence=Array.from({length},(_,i)=>i).find(i=>{const a=releaseRuns[0]?.trace[i],b=releaseRuns[1]?.trace[i];return a?.component!==b?.component||a?.operation!==b?.operation||a?.attempt!==b?.attempt});
 const maxRuns=Math.max(1,...data.releases.map(r=>r.result.runs.length));
 const nodes=Array.from({length},(_,i)=>{const a=releaseRuns[0]?.trace[i],b=releaseRuns[1]?.trace[i];const eventDifference=a?.component!==b?.component||a?.operation!==b?.operation||a?.attempt!==b?.attempt;const hasReadback=releaseRuns.some(r=>r?.trace?.[i]?.record&&r.records.some(rec=>rec.id===r.trace[i].record));return {i,a,b,eventDifference,hasReadback,source:!!(a?.sources?.length||b?.sources?.length),unknown:!a||!b||!!((a?.record||b?.record)&&!hasReadback),retry:(a?.attempt??0)>1||(b?.attempt??0)>1}});
 const filtered=nodes.filter(n=>filter==='all'||(filter==='difference'&&n.eventDifference)||(filter==='records'&&n.hasReadback)||(filter==='source'&&n.source)||(filter==='unknown'&&n.unknown)||(filter==='retry'&&n.retry));
 return <section className="replay-panel" aria-label="Paired execution replay"><div className="replay-head"><div><small className="overline">Paired trace</small><h4>Inspect the recorded path</h4><p>Step by event sequence position; not wall-clock synchronization.</p></div>{maxRuns>1&&<label className="inline-label">Repetition <select value={runIndex} onChange={e=>{setRunIndex(Number(e.target.value));setStep(0);setPlaying(false)}}>{Array.from({length:maxRuns},(_,i)=><option key={i} value={i}>{i+1}</option>)}</select></label>}</div><div className="replay-controls"><button type="button" className="secondary-button" onClick={()=>{if(activeStep===length-1)setStep(0);setPlaying(p=>!p)}}>{playing?'Pause':'Play'}</button><button type="button" className="icon-button" aria-label="Previous trace event" disabled={activeStep===0} onClick={()=>{setPlaying(false);setStep(Math.max(0,activeStep-1))}}><Icon name="left"/></button><label className="scrub-label"><span>Event {activeStep+1} / {length}</span><input className="scrubber" aria-label="Replay event position" type="range" min={0} max={length-1} value={activeStep} onChange={e=>{setPlaying(false);setStep(Number(e.target.value))}}/></label><button type="button" className="icon-button" aria-label="Next trace event" disabled={activeStep>=length-1} onClick={()=>{setPlaying(false);setStep(Math.min(length-1,activeStep+1))}}><Icon name="right"/></button>{divergence!==undefined&&<button type="button" className="text-button" onClick={()=>{setFilter('all');setPlaying(false);setStep(divergence)}}>First difference</button>}</div><JudgeWitnessLanes data={data} runIndex={runIndex} step={activeStep}/><label className="graph-filter">Filter reported events <select aria-label="Filter reported events" value={filter} onChange={e=>{setPlaying(false);setFilter(e.target.value as typeof filter)}}><option value="all">All events</option><option value="difference">Sequence differences</option><option value="records">With independent record readback</option><option value="source">With source references</option><option value="unknown">Unknown or missing counterpart</option><option value="retry">Retry attempts</option></select></label><p className="micro">Graph alignment is derived from event sequence, not proof of causality. Reported operations are telemetry; only readback links establish durable records.</p><ol className="investigation-graph" aria-label="Recorded execution events">{filtered.map(({i,a,b,hasReadback,unknown,eventDifference})=><li key={i}><button type="button" aria-pressed={activeStep===i} className={eventDifference?'graph-node graph-divergence':'graph-node'} onClick={()=>{setPlaying(false);setStep(i)}}><small>Event {i+1}{i===divergence?' · First reported difference':''}</small><strong>{a?.component??'No reference event'}{b?.component!==a?.component?' → '+(b?.component??'No candidate event'):''}</strong><span>{a?.operation??'Not reported'}{b?.operation!==a?.operation?' / '+(b?.operation??'Not reported'):''}</span><small>{hasReadback?'Record readback available':unknown?'Unknown / incomplete counterpart':'Reported trace only'}</small></button></li>)}</ol>{filtered.length===0&&<p role="status" className="subtle-box">No events match this filter. This does not establish absence of a durable effect.</p>}<div className="replay-pair">{releaseRuns.map((r,i)=>{const e=r?.trace?.[activeStep];return <article key={i} className="trace-card"><small>{i?'Candidate':'Reference'} · {data.releases[i]?.build}</small>{e?<><div className="trace-stage"><span>{e.component}</span><span>Attempt {e.attempt}</span></div><strong>{e.operation}</strong>{e.record&&<><code>Record {shortId(e.record)}</code>{r?.records.find(rec=>rec.id===e.record)&&<button type="button" className="text-button" disabled={stale} onClick={()=>{const observed=r?.records.find(rec=>rec.id===e.record);if(observed)openEffect(observed.effect)}}>Inspect durable record <Arrow/></button>}</>}<span className="micro">{e.observedAt!==undefined?formatTime(e.observedAt):'Observation time unavailable'}</span>{e.sources?.length?<details open><summary>Source references ({e.sources.length})</summary><ul>{e.sources.map((s,j)=><li key={j}><SourceLocation {...s} data={data}/></li>)}</ul></details>:<p className="micro">Source location not supplied.</p>}</>:<p>No reported event at this position.</p>}</article>})}</div></section>
}
function FixtureFlow({params}:{params:Params}){
 return <div className="fixture-flow" aria-label="Selected comparison scope: same logical request and selected failure schedule">
  <div className="fixture-release"><small>Reference release</small><strong>{params.baseline} · {builds[params.baseline].split(' · ')[1]}</strong></div>
  <div className="fixture-connector"><svg viewBox="0 0 180 26" fill="none" aria-hidden="true" preserveAspectRatio="none"><path d="M1 13H80L90 2L100 13H179M80 13L90 24L100 13" stroke="currentColor" strokeWidth="1.2" vectorEffect="non-scaling-stroke"/><circle cx="90" cy="13" r="3" fill="currentColor"/></svg><span>Same request<br/>Same schedule</span></div>
  <div className="fixture-release"><small>Candidate release</small><strong>{params.candidate} · {builds[params.candidate].split(' · ')[1]}</strong></div>
 </div>
}
function RecordGlyphs({count}:{count:number|null|undefined}){
 if(typeof count!=='number'||!Number.isInteger(count)||count<1)return null;
 return <span className="record-glyphs" aria-hidden="true">{Array.from({length:Math.min(6,count)},(_,i)=><i key={i}/>)}{count>6?'…':null}</span>
}

/* Build 66 · Release summary helpers */
function countsKeyClass(key:string){
 const base='release-count';
 const byKey:{[k:string]:string}={unchanged_supported:'verified',newly_contradicted:'regressed',unresolved:'unresolved',applicability_changed:'scope-changed',possible_fix:'potentially-repaired'};
 return base+' '+base+'-'+byKey[key];
}
function countsLabel(key:string){
 const byKey:{[k:string]:string}={unchanged_supported:'verified',newly_contradicted:'regressed',unresolved:'unresolved',applicability_changed:'changed scope',possible_fix:'potentially repaired'};
 return byKey[key];
}
function releaseSummaryNote(data:Comparison):string{
 const {transitions}=data.comparison;const regressed=transitions.filter(t=>t.transition==='newly_contradicted').length;const unresolved=transitions.filter(t=>t.transition==='unresolved').length;const changedScope=transitions.filter(t=>t.transition==='applicability_changed').length;const repaired=transitions.filter(t=>t.transition==='possible_fix').length;const verified=transitions.filter(t=>t.transition==='unchanged_supported').length;
 if(regressed>0)return regressed+' contradicted promise'+(regressed>1?'s':'')+'. Hold the candidate and run the same schedule on the repair.';
 if(unresolved>0)return unresolved+' obligation'+(unresolved>1?'s':'')+' without enough evidence to decide. Get an independent read before concluding.';
 if(changedScope>0)return changedScope+' obligation'+(changedScope>1?'s':'')+' changed scope between releases — review applicability before trusting the verdict.';
 if(repaired>0)return repaired+' potentially repaired promise'+(repaired>1?'s':'')+'. Run the same schedule on the repaired release to confirm.';
 return verified>0?verified+' verified promise'+(verified>1?'s':'')+'. No new contradiction in this tested schedule.':'No obligations to compare in this selection.';
}
function Outcome({data,executed,stale,openEffect,exportResult}:{data:Comparison;executed:Params;stale:boolean;openEffect:(effect:string)=>void;exportResult:(format:'json'|'markdown')=>void}){
 const [tab,setTab]=useState<'summary'|'replay'>('summary');const [perspective,setPerspective]=useState<'release'|'developer'|'support'>('release');const finding=data.comparison.finding;
 const effects=executed.effects;
 const excluded=judgeEffects.filter(effect=>!effects.includes(effect));
 const changes=data.comparison.transitions.filter(item=>item.transition==='Newly contradicted');
 const described=changes.map(({id})=>{
  const before=data.releases[0].counts?.[id],after=data.releases[1].counts?.[id];
  if(typeof before!=='number'||typeof after!=='number'||after<=before)return null;
  const delta=after-before;
  const record=id==='job'?'confirmation job':'booking';
  return `${delta===1?'One':delta} extra ${record}${delta===1?'':'s'}`;
 }).filter(Boolean);
 const headline=changes.length?'New contradiction in the selected scope':/unresolved/i.test(finding)?'Evidence is incomplete.':finding==='No alert'?'No contradiction in this schedule.':finding;
 const resultRevision=data.provenance?.sourceRevision??data.revision;
 const resultID=data.comparisonId;
 const focusEffect=changes[0]?.id??effects[0];
 const focusClause=data.guide.clauses.find(c=>c.effect===focusEffect);
 const focusCounts=data.releases.map(r=>r.counts?.[focusEffect]??null);

 return <section className={'outcome '+tone(finding)} aria-label="Comparison result" id="comparison-result" tabIndex={-1}><header className="outcome-header"><div><div className="overline">{stale?'Historical comparison':'Executed comparison'} · Workshop registration</div><h3>{described.length?described.join(" · "):headline}</h3>{changes.length>0&&<div>{changes.map(({id})=><button type="button" className="effect-link" key={id} disabled={stale} onClick={()=>openEffect(id)}>{data.guide.clauses.find(clause=>clause.effect===id)?.text} <Arrow/></button>)}</div>}</div><Chip text={finding}/></header>
 <section className="result-snapshot" aria-label="Primary observed difference">
 <div className="snapshot-expected"><small>Expected · reviewed clause</small><strong>{focusClause?.text??'No clause supplied'}</strong></div>
 <div className="snapshot-counts">{focusCounts.map((n,i)=><div key={i} className={i&&changes.some(c=>c.id===focusEffect)?'snapshot-contradicted':''}><span>{i?'Candidate':'Reference'} · {data.releases[i]?.build}</span><strong>{n===null?'Unknown':n}</strong><small>{effectText(focusEffect)}</small></div>)}</div>
 <div className="snapshot-foot"><span>{executed.repeats>1?'First repetition counts · ':''}{focusCounts.some(x=>x===null)?'Not observed':'Independent readback · selected fixture'}</span><button type="button" className="text-button" disabled={stale} onClick={()=>openEffect(focusEffect)}>Open evidence <Arrow/></button></div>
 </section>
 <div className="finding-first"><p><strong>{changes.length?'Regression detected in the reviewed promise.':/unresolved/i.test(finding)?'Cannot conclude from the supplied evidence.':finding==='No alert'?'No new contradiction in this tested schedule.':'Review the reported change.'}</strong> {data.releases[0]?.retry.screen===data.releases[1]?.retry.screen?'Both releases returned the same user-facing retry response.':'The releases returned different retry responses.'} Email delivery: <strong>{data.delivery.toLowerCase()}</strong>.</p><p className="micro">Reviewed user-facing guidance</p><p className="guide-quote">{data.guide.text}</p>{excluded.length>0&&<p className="scope-note">Untested: {excluded.map(effectText).join(', ')}. The verdict applies only to the reviewed selection.</p>}</div>
 <div className="run-meta"><span>Reference <strong>{executed.baseline}</strong></span><span>Candidate <strong>{executed.candidate}</strong></span><span>{schedules[executed.schedule]}</span><span>{executed.withhold?'Readback withheld':'Trusted readback'}</span>{executed.repeats>1&&<span>{executed.repeats} repetitions · counts from first repetition</span>}<span>{stale?'Previous result · historical':'Current result'}</span>{resultRevision&&<span>Source <code>{shortId(resultRevision)}</code></span>}</div>
 <div className="release-summary" aria-label="Release summary"><div className="release-summary-head"><span className="overline">Release summary</span><h3>{headline}</h3></div><div className="release-summary-counts">{['unchanged_supported','newly_contradicted','unresolved','applicability_changed','possible_fix'].map(key=>{const count=data.comparison.transitions.filter(t=>t.transition===key).length;return count>0?<button type="button" key={key} className={countsKeyClass(key)} onClick={()=>setTab('summary')}>{count} <span className="release-count-label">{countsLabel(key)}</span></button>:null}).filter(Boolean)}</div><p className="release-summary-note">{releaseSummaryNote(data)}</p></div>
 {stale&&<p className="stale-banner" role="status">This is a historical result for the parameters above. Run a successful new comparison to verify your current selection.</p>}
 <aside className="judge-recommendation" aria-label="Recommendation for this run"><small className="overline">What should I do?</small><p>{stale?'This receipt is historical. Re-run before deciding.':/unresolved/i.test(finding)?'Do not advise a retry from this screen. Get an independent read of the same request first.':changes.length?'Hold this candidate for the affected promise. Inspect the duplicate, then run the same schedule on the repair.':'No new contradiction here is not a blanket retry guarantee. Check the individual clauses and test other schedules.'}</p><a href="#cooked-journey">Inspect a separate recorded repair case ↓</a></aside>
 <div className="tab-bar"><div role="group" aria-label="Result view" className="segments"><button type="button" aria-pressed={tab==='summary'} onClick={()=>setTab('summary')}>Summary</button><button type="button" aria-pressed={tab==='replay'} onClick={()=>setTab('replay')}>Replay</button></div><div className="report-actions"><button type="button" className="text-button" onClick={()=>exportResult('markdown')} disabled={stale}>Download report <Icon name="download"/></button><button type="button" className="text-button" onClick={()=>exportResult('json')} disabled={stale}>Export JSON <Icon name="download"/></button></div></div>
 <div className="perspective-panel"><div className="segments" role="group" aria-label="Audience perspective"><button type="button" aria-pressed={perspective==='release'} onClick={()=>setPerspective('release')}>QA / release</button><button type="button" aria-pressed={perspective==='developer'} onClick={()=>setPerspective('developer')}>Developer</button><button type="button" aria-pressed={perspective==='support'} onClick={()=>setPerspective('support')}>Support</button></div>{perspective==='release'?<p>Compare broken obligations and inspect the independent record counts below. <strong>{data.comparison.transitions.length}</strong> selected clause(s), {executed.repeats} controlled repetition(s). A newly contradicted clause requires review before release; unresolved evidence is not a pass.</p>:perspective==='developer'?<p>Open <button type="button" className="text-button" onClick={()=>setTab('replay')}>execution graph and source references</button> to inspect reported events and their available evidence. Reproduce the selected release pair and failure schedule; use the observed witness records for regression-test assertions. A source-level cause is only a hypothesis until tested.</p>:<p>{/unresolved/i.test(finding)?'The observed response does not establish what persisted. Check authoritative records before giving retry guidance.':changes.length?'The controlled comparison contradicted at least one promise. Escalate the finding with its evidence; do not assume a real user should retry.':'The selected synthetic schedule shows no new contradiction; this is not a general assurance that retry is safe.'} Actual delivery remains {data.delivery.toLowerCase()}.</p>}</div>
 {tab==='summary'?<>
 <table className="outcome-table"><caption className="sr-only">Observed results of reference and candidate releases</caption><colgroup><col className="col-label"/><col/><col/></colgroup><thead><tr><th scope="col">Observed effect</th>{data.releases.map((r,i)=><th scope="col" key={i}><span>{i?'Candidate':'Reference'}</span><strong>{r.build}</strong><code>{r.result.revision}</code></th>)}</tr></thead><tbody><tr><th scope="row">Portal response</th>{data.releases.map((r,i)=><td key={i}><small className="http-status">HTTP {r.first.status} to {r.retry.status}</small><span>{r.retry.screen}</span></td>)}</tr>{effects.map(effect=>{const transition=data.comparison.transitions.find(t=>t.id===effect);return <tr key={effect} className={tone(transition?.transition??'')==='bad'?'contradicted-row':''}><th scope="row"><button className="effect-link" type="button" disabled={stale} onClick={()=>openEffect(effect)}>{effectText(effect)} <Arrow/></button></th>{data.releases.map((r,i)=><td key={i}><div className="metric-stack"><strong className="metric-value">{r.counts?.[effect]??'—'}</strong><RecordGlyphs count={r.counts?.[effect]}/></div><small>{r.counts?.[effect]===undefined||r.counts===null?'Unknown':'records'}</small></td>)}</tr>})}<tr><th scope="row">Email delivery</th>{data.releases.map((_,i)=><td key={i}><span className="delivery-unknown">{data.delivery}</span></td>)}</tr></tbody></table>
 <div className="obligation-heading"><div><small className="overline">Reviewed promise · {data.guide.guide} / rev {data.guide.revision}</small><h4>Which obligation changed?</h4></div><span className="micro">Select a clause to inspect evidence.</span></div>
 <p className="guide-quote">{excluded.length?data.guide.clauses.filter(clause=>effects.some(effect=>effect===clause.effect)).map(clause=>clause.text).join(" · "):data.guide.text}</p>{excluded.length>0&&<p className="scope-note">Untested scope: {excluded.map(effectText).join(", ")}. This result covers only the selected promise.</p>}<div className="clauses">{data.comparison.transitions.map(t=>{const c=data.guide.clauses.find(g=>g.effect===t.id);return <button type="button" className={'clause-button '+tone(t.transition)} disabled={stale} onClick={()=>openEffect(t.id)} key={t.id}><span><small>{t.transition}</small><strong>{c?.text??t.id}</strong></span><span>Inspect <Arrow/></span></button>})}</div>
 </>:<PairedReplay data={data} stale={stale} openEffect={openEffect}/>}
 <details className="provenance"><summary>Reproduction and evidence scope</summary><dl><div><dt>Deployment source</dt><dd>{resultRevision??'Not supplied'}</dd></div><div><dt>Source origin</dt><dd>{data.provenance?.sourceRevisionOrigin??'unavailable'}</dd></div><div><dt>Mode</dt><dd>{data.provenance?.mode??'Hosted judge demo'}</dd></div><div><dt>Run receipt</dt><dd><code>{resultID??'Not supplied'}</code></dd></div><div><dt>Observed at</dt><dd>{formatTime(data.executedAt??data.observedAt)}</dd></div><div><dt>Evidence state</dt><dd>{data.evidence?.mode??(executed.withhold?'Withheld':'Available')} · disposable, not retained</dd></div>{data.evidence?.receiptDigest&&<div><dt>Receipt digest</dt><dd><code>{data.evidence.receiptDigest}</code></dd></div>}</dl><a href={data.provenance?.sourceRevisionOrigin==='vercel-git'&&resultRevision&&/^[a-f0-9]{40}$/i.test(resultRevision)?repo+'/tree/'+resultRevision:repo}>Inspect source <Arrow/></a></details>
 <p className="scope-note"><Icon name="info"/> Findings apply to the selected synthetic Workshop schedule and reviewed obligations. A successful response does not prove actual delivery.</p></section>
}
function CookedGallery({recorded,error}:{recorded:Recorded|null;error:boolean}){
 const [index,setIndex]=useState(0);
 const images=['/demo/release/browser/01-pass-ready.png','/demo/release/browser/02-native-503-alert.png','/demo/release/browser/03-retry-confirmed.png'];
 const titles=['Pass ready before failure','Native HTTP 503 alert','Retry succeeds after recovery'];
 return <section className="section-block cooked-block" id="evidence"><header className="section-heading"><div><div className="overline">03 / Recorded external validation</div><h2><ShinyText text="Beyond the fixture." color="#f0f7f3" shineColor="#b7fae7" speed={1.4} trigger="view" /></h2></div><p>Real local Cooked capture, with a separately identified controlled seeded regression. Historical evidence — separate from the live Workshop above and native Cooked local runner.</p></header>{recorded?<><div className="gallery-surface"><figure className="gallery-figure"><img key={images[index]} src={images[index]} alt={titles[index]} loading="lazy" decoding="async"/><figcaption aria-live="polite"><span>{titles[index]} · recorded</span><span>{index+1} / {images.length}</span></figcaption></figure><div className="gallery-copy"><span className="overline">Recorded source / {recorded.label}</span><h3>Pre-write failure. Retry observed.</h3><p>The authentic pre-write HTTP 503 and retry were captured from the local application. These screenshots are historical evidence.</p><div className="gallery-controls"><button type="button" className="icon-button" aria-label="Previous screenshot" onClick={()=>setIndex(i=>(i+images.length-1)%images.length)}><Icon name="left"/></button><div className="gallery-dots">{images.map((_,i)=><button type="button" className={index===i?'selected':''} key={i} aria-label={'Show screenshot '+(i+1)} aria-pressed={index===i} onClick={()=>setIndex(i)}/>)}</div><button type="button" className="icon-button" aria-label="Next screenshot" onClick={()=>setIndex(i=>(i+1)%images.length)}><Icon name="right"/></button></div><small>Source revision <code title={recorded.sourceRevision}>{shortId(recorded.sourceRevision)}</code></small></div></div><div className="recorded-cases">{recorded.examples.map(ex=><details key={ex.id}><summary><span><strong>{ex.title}</strong><small>Recorded case · {ex.id}</small></span><Chip text={ex.finding}/></summary><p>{ex.summary}</p><ol>{ex.steps.map((step,i)=><li key={i}><strong>{step.label}</strong><p>{step.detail}</p></li>)}</ol></details>)}</div></>:<p role="status">{error?'Recorded evidence is unavailable. See the repository reproduction guide.':'Loading recorded evidence…'}</p>}</section>
}
function Architecture(){return <section className="section-block architecture" id="method"><header className="section-heading"><div><div className="overline">04 / Method</div><h2>Evidence before advice.</h2></div><p>A human-readable contract, controlled replay, independent ledger readback and a clause-level verdict.</p></header><ol className="method-flow">{[['Review','A specific guidance clause'],['Replay','Two releases, same scope'],['Read','Disposable SQLite ledgers'],['Compare','Supported, refuted or unresolved']].map(([title,detail],i)=><li key={title}><span className="method-index">0{i+1}</span><h3>{title}</h3><p>{detail}</p></li>)}</ol><div className="scope-grid"><article><small className="overline">Hosted judge</small><h3>Live synthetic execution</h3><p>Workshop comparison on disposable ledgers; no persistent sessions, live payments or email delivery.</p></article><article><small className="overline">Full local workspace</small><h3>Persistent investigation</h3><p>Source review, retained evidence and approval workflows in the full repository, with optional real local Cooked integration.</p><a href={repo}>Reproduction guide <Arrow/></a></article></div></section>}

type AuthSessionSnapshot = {
 user: { id: string; name?: string; email?: string; image?: string | null };
 session: { id: string; expiresAt: string | Date };
} | null;

function AuthSessionProbe({onUpdate}:{onUpdate:(next:{pending:boolean;session:AuthSessionSnapshot;error:unknown})=>void}){
 const {data,isPending,error}=authClient.useSession();
 const session=data?.session&&data.user?{user:data.user,session:data.session}:null;
 useEffect(()=>{onUpdate({pending:isPending,session,error})},[isPending,error,session?.user.id,session?.session.id,onUpdate]);
 return null;
}

export default function App(){
 const [params,setParams]=useState<Params>(defaults);const paramsRef=useRef<Params>(defaults);const [result,setResult]=useState<{data:Comparison;input:Params;exchange:JudgeRequest;context:JudgeContext}|null>(null);const [resultCurrent,setResultCurrent]=useState(false);const [busy,setBusy]=useState(false);const [message,setMessage]=useState('Ready to run a controlled comparison.');const [failed,setFailed]=useState(false);const request=useRef<{id:number;controller?:AbortController}>({id:0});const [recorded,setRecorded]=useState<Recorded|null>(null);const [provenance,setProvenance]=useState<Provenance|null>(null);const [versionProvenance,setVersionProvenance]=useState<Provenance|null>(null);const [recordedError,setRecordedError]=useState(false);const [effect,setEffect]=useState<string|null>(null);
 const resultRef=useRef<HTMLDivElement>(null);
 // React commits asynchronous results after the network promise resolves. Focus only
 // after the new result actually mounts, not an animation frame racing the commit.
 useLayoutEffect(()=>{
  if(!resultCurrent||!result||request.current.id!==result.exchange.generation)return;
  const node=resultRef.current?.querySelector<HTMLElement>('#comparison-result');
  if(node){node.focus({preventScroll:true});node.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}
 },[result,resultCurrent]);
 const [authEnabled,setAuthEnabled]=useState<boolean|null>(null);
 const [authSnap,setAuthSnap]=useState<{pending:boolean;session:AuthSessionSnapshot;error:unknown}>({pending:true,session:null,error:null});
 const handleAuthUpdate=useCallback((next:{pending:boolean;session:AuthSessionSnapshot;error:unknown})=>setAuthSnap(next),[]);
 const session=authEnabled===true?authSnap.session:null;
 const authPending=authEnabled===null||(authEnabled===true&&authSnap.pending);
 const authError=authEnabled===true?authSnap.error:null;
 const [authState,setAuthState]=useState<'loading'|'ready'|'unconfigured'>('loading');
 const [signingIn,setSigningIn]=useState(false);
 const [signInNote,setSignInNote]=useState<string|null>(null);
 const [overview,setOverview]=useState<WorkspaceOverview|null>(null);
 useEffect(()=>{
  if(authEnabled===false){setAuthState('unconfigured');setSignInNote(null);setOverview(null);return}
  if(authPending)return;
  if(!session){
   if(authError){
    const status=typeof authError==='object'&&'status' in authError&&typeof (authError as {status?:unknown}).status==='number'?(authError as {status:number}).status:null;
    setAuthState('unconfigured');
    setSignInNote(status===503?null:'Sign-in is currently unavailable on this deployment.');
   }else{
    setAuthState('ready');
    setSignInNote(null);
   }
   setOverview(null);
   return;
  }
  setAuthState('ready');
  setSignInNote(null);
  let active=true;
  fetchWorkspaceOverview().then(data=>{if(active)setOverview(data)}).catch(()=>{if(active)setOverview(null)});
  return()=>{active=false};
 },[authEnabled,authPending,authError,session?.user.id,session?.session.id]);
 useEffect(()=>{
  const controller=new AbortController();
  fetch('/api/compare',{signal:controller.signal,cache:'no-store'}).then(async r=>{if(!r.ok)throw new Error('Unavailable');return r.json()}).then(d=>{if(!controller.signal.aborted){setRecorded(d.recorded??null);setProvenance(d.provenance??null)}}).catch(()=>{if(!controller.signal.aborted)setRecordedError(true)});
  fetch('/api/version',{signal:controller.signal,cache:'no-store'}).then(async r=>{if(!r.ok)throw new Error('Unavailable');return r.json()}).then(d=>{
   if(controller.signal.aborted)return;
   if(d&&typeof d.version==='string')setVersionProvenance(d as Provenance);
   setAuthEnabled(typeof d?.authConfigured==='boolean'?d.authConfigured:true);
  }).catch(()=>{if(!controller.signal.aborted)setAuthEnabled(false)});
  return()=>{controller.abort();request.current.controller?.abort()};
 },[]);
 const explore=useCallback(()=>{
  const heading=document.getElementById('workbench-heading');
  heading?.focus({preventScroll:true});
  heading?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
 },[]);
 function change<K extends keyof Params>(key:K,value:Params[K]){
  const next={...paramsRef.current,[key]:value};paramsRef.current=next;setParams(next);request.current.controller?.abort();request.current={id:request.current.id+1};setBusy(false);setResultCurrent(false);setFailed(false);setEffect(null);if(next.withhold)setResult(null);setMessage('Inputs updated. Run a new comparison.');
 }
 async function run(input:Params=paramsRef.current){
  const frozen:Params={...input};paramsRef.current=frozen;setParams(frozen);request.current.controller?.abort();const controller=new AbortController();const id=request.current.id+1;request.current={id,controller};setBusy(true);setResultCurrent(false);setFailed(false);setEffect(null);if(frozen.withhold)setResult(null);setMessage('Executing both releases and reading isolated ledgers…');
  const timeout=setTimeout(()=>controller.abort('Comparison timed out'),30000);
  try{
   const metadataResponse=await fetch('/api/compare',{signal:controller.signal,cache:'no-store'});
   if(!metadataResponse.ok)throw new Error('Comparison metadata unavailable. Try again.');
   const context=await metadataResponse.json() as JudgeContext;
   const exchange=await createJudgeRequest(frozen,context,crypto.randomUUID(),id);
   if(request.current.id!==id||controller.signal.aborted)return;
   const response=await fetch('/api/compare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(exchange),signal:controller.signal,cache:'no-store'});
   const data=await response.json() as Comparison & {error?:string};
   if(!response.ok)throw new Error(data.error??'Comparison request failed');
   await validateJudgeResponse(data,exchange,context);
   if(request.current.id!==id||controller.signal.aborted||!sameParams(paramsRef.current,frozen))return;
   setResult({data,input:frozen,exchange,context});setResultCurrent(true);setMessage('Comparison complete: '+data.comparison.finding+'.');

  }catch(e){if(request.current.id===id){setResult(null);setEffect(null);setFailed(true);setMessage(controller.signal.aborted?'Comparison cancelled or timed out. Try again.':e instanceof Error?e.message:'Comparison unavailable. Please retry.')}}finally{clearTimeout(timeout);if(request.current.id===id)setBusy(false)}
 }
 function stopWaiting(){
  request.current.controller?.abort();request.current={id:request.current.id+1};setBusy(false);setResultCurrent(false);setFailed(true);setEffect(null);
  setMessage('Stopped waiting for comparison. No current verdict was accepted. A disposable server run may still finish.');
 }
 async function exportCurrent(format:'json'|'markdown'='json'){
  if(!result||!resultCurrent||busy||!sameParams(paramsRef.current,result.input)||request.current.id!==result.exchange.generation)return;
  try{
   await validateJudgeResponse(result.data,result.exchange,result.context);
   if(request.current.id===result.exchange.generation)saveReport(result.data,format);
  }catch(error){
   if(request.current.id!==result.exchange.generation)return;
   setResult(null);setResultCurrent(false);setEffect(null);setFailed(true);
   setMessage(error instanceof Error?error.message:'Export could not be verified. Run the comparison again.');
  }
 }
 const stale=!!result&&(!resultCurrent||!sameParams(params,result.input));
 async function handleSignIn(){
  if(signingIn)return;
  setSigningIn(true);
  try{
   const outcome=await signInWithGoogle();
   if(outcome.error){setSignInNote(outcome.error);setAuthState('unconfigured')}
  }finally{setSigningIn(false)}
 }
 async function handleSignOut(){
  try{
   await authClient.signOut();
   setOverview(null);
  }catch{
   setFailed(true);
   setMessage('Sign-out failed. Refresh the page to check your session state.');
  }
 }
 function openWorkspace(){
  document.getElementById('workspace')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
 }
 const activeProvenance=versionProvenance??provenance;
 const footerRev=activeProvenance?.sourceRevision??null;
 const footerLinkable=!!(footerRev&&/^[a-f0-9]{40}$/i.test(footerRev)&&activeProvenance?.sourceRevisionOrigin==='vercel-git');
 const revisionMismatch=!!(versionProvenance?.sourceRevision&&provenance?.sourceRevision&&versionProvenance.sourceRevision!==provenance.sourceRevision);
 return <>
 {authEnabled===true&&<AuthSessionProbe onUpdate={handleAuthUpdate}/>}
 <a href="#workbench" className="skip-link" onClick={event=>{event.preventDefault();explore()}}>Skip to live comparison</a>
 <Landing onRun={()=>{explore();void run(defaults)}} onExplore={explore} busy={busy} session={session} authState={authState} signingIn={signingIn} onSignIn={()=>void handleSignIn()} onSignOut={()=>void handleSignOut()} onOpenWorkspace={openWorkspace} signInNote={signInNote}/>
 <main className="judge-main">
 {session&&<WorkspacePanel session={session} overview={overview} onRefresh={()=>fetchWorkspaceOverview().then(setOverview).catch(()=>setOverview(null))}/>}
 <section id="workbench" className="section-block comparison-block" aria-labelledby="workbench-heading"><header className="section-heading"><div><div className="overline">01 / Live judge workbench</div><h2 id="workbench-heading" tabIndex={-1}>Look past the success screen.</h2></div><p>Run the same logical request twice under a controlled retry schedule. Both releases execute server-side; the ledger decides the verdict.</p></header>
 <div className="workbench-shell"><div className="workbench-top"><span className="live-indicator"><span aria-hidden="true"/> Live comparison</span><span>Stateless · synthetic Workshop</span></div>
 <FixtureFlow params={params}/>
 <form className="control-panel" onSubmit={e=>{e.preventDefault();void run()}}><div className="control-grid"><label><span>Reference release</span><select aria-label="Reference release" value={params.baseline} onChange={e=>change('baseline',e.target.value as Build)}>{Object.entries(builds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label><span>Candidate release</span><select aria-label="Candidate release" value={params.candidate} onChange={e=>change('candidate',e.target.value as Build)}>{Object.entries(builds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label className="schedule-field"><span>Failure schedule</span><select aria-label="Failure schedule" value={params.schedule} onChange={e=>change('schedule',e.target.value as Schedule)}>{Object.entries(schedules).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
 <div className="control-grid"><label className="reviewed-scope-field"><span>Reviewed scope</span><select aria-label="Reviewed scope" value={params.effects.join(',')} onChange={e=>change('effects',judgeEffects.filter(effect=>e.target.value.split(',').includes(effect)))}><option value="booking,job">Booking and confirmation job</option><option value="booking">Booking only</option><option value="job">Confirmation job only</option></select></label><label><span>Repetitions</span><select aria-label="Repetitions" value={params.repeats} onChange={e=>change('repeats',Number(e.target.value))}>{[1,2,3].map(number=><option key={number}>{number}</option>)}</select></label></div>
 <div className="control-actions"><label className="switch-label"><input type="checkbox" role="switch" checked={params.withhold} onChange={e=>change('withhold',e.target.checked)}/><span className="switch-track" aria-hidden="true"><span/></span><span><strong>Withhold trusted readback</strong><small>Demonstrate principled abstention</small></span></label><button className="run-button" type="submit" disabled={busy}>{busy?<><span className="spinner" aria-hidden="true"/> Running…</>:<>Run comparison <Arrow/></>}</button>{busy&&<button type="button" className="secondary-button" onClick={stopWaiting}>Stop waiting</button>}</div></form>
 <div className="presets"><span>Quick experiments</span><button type="button" disabled={busy} onClick={()=>void run({...defaults})}>Seeded divergence</button><button type="button" disabled={busy} onClick={()=>void run({...defaults,candidate:'A'})}>Same-release control</button><button type="button" disabled={busy} onClick={()=>void run({...defaults,withhold:true})}>No trusted evidence</button><button type="button" disabled={busy} onClick={()=>void run({...defaults,baseline:'B',candidate:'A'})}>Possible fix</button></div>
 <p role="status" aria-live="polite" className={'status-line '+(failed?'error-message':'')}><span className={'status-mark '+(busy?'working':'')}/>{message}</p>
 <div ref={resultRef} aria-busy={busy}>{result?<Outcome key={result.data.comparisonId??JSON.stringify(result.input)} data={result.data} executed={result.input} stale={stale||busy} openEffect={setEffect} exportResult={format=>void exportCurrent(format)}/>:<div className="empty-state"><Icon name="target" className="empty-orbit"/><div><strong>{busy?'Comparing the selected releases…':failed?'No current verified result.':'No comparison executed yet.'}</strong><p>{busy?'Wait for the controlled run and independent readback.':failed?'No verdict is available. Review the status above, then retry the comparison.':'Start with the seeded divergence or choose your own release pair. The result will show the reviewed promise, observed effects and evidence.'}</p></div></div>}</div>
 </div></section>
 <CookedJourney/>
 <section className="section-block abstain-block" id="abstention"><div className="overline">02 / The principle</div><div><h2>Know when<br/> not to conclude.</h2><div><p>The evidence boundary is part of the result. Without trusted ledger readback, the system should not infer durable state from a successful HTTP response.</p><button type="button" className="secondary-button" disabled={busy} onClick={()=>void run({...defaults,withhold:true})}>Run withheld-evidence experiment <Arrow/></button></div></div></section>
 <Suspense fallback={<p role="status">Loading recorded library evidence…</p>}><LibraryReplayPanel/></Suspense>
 <CookedGallery recorded={recorded} error={recordedError}/>
 <Architecture/>
 <DeveloperExplorer onRunWorkshop={()=>{explore();void run(defaults)}}/>
 <RemediationPanel/>
 <ReleaseImpactPanel signedIn={!!session} authUnavailable={authState==='unconfigured'}/>
 </main><footer className="judge-footer"><div><a href="/" className="footer-brand"><img src="/mark.svg" alt="" width={28} height={28}/> After the Click</a><span>Evidence before advice.</span></div><div>{revisionMismatch?<span className="footer-warning" role="status">Source revision mismatch between /api/version and /api/compare — reload before relying on results.</span>:<span>{activeProvenance?.version?'Judge v'+activeProvenance.version:'Release judge demo'} · {footerRev?<>Source {footerLinkable?<a href={repo+'/tree/'+footerRev}><code title={footerRev}>{shortId(footerRev)}</code></a>:<code title={footerRev}>{shortId(footerRev)}</code>}{activeProvenance?.sourceRevisionOrigin==='build-manifest'?' (build manifest)':''}</>:'Deployment source unavailable'}</span>}<a href={reviewBranch}>GitHub <Arrow/></a></div></footer>
 {effect&&result&&!stale&&<EvidenceDrawer effect={effect} data={result.data} onClose={()=>setEffect(null)}/>}
 </>
}
