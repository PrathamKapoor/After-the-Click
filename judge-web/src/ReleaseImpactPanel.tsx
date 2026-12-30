import {useEffect,useRef,useState} from 'react';

type Obj=Record<string,unknown>;
type Impact={version:1;baseRevision:string;candidateRevision:string;changes:Obj[];nodes:Obj[];edges:Obj[];obligations:Obj[];selection:Obj;fallbackReasons:unknown[]};
const object=(v:unknown):v is Obj=>!!v&&typeof v==='object'&&!Array.isArray(v);
const display=(v:unknown):string=>v===undefined||v===null?'Not supplied':typeof v==='string'?v:typeof v==='object'?JSON.stringify(v,null,2):String(v);
const rows=(v:unknown):Obj[]=>Array.isArray(v)?v.filter(object):[];
const values=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const classes=['STATIC','INFERRED','OBSERVED','REVIEWED','VERIFIED','STALE','UNKNOWN'];
const dispositions=['affected','unaffected','unknown','stale'];
function parseReport(v:unknown):Impact{
 if(!object(v)||v.version!==1||typeof v.baseRevision!=='string'||typeof v.candidateRevision!=='string'||!object(v.selection))throw Error('A version 1 release-impact report with exact revisions and selection is required.');
 for(const key of ['changes','nodes','edges','obligations'])if(!Array.isArray(v[key])||!(v[key] as unknown[]).every(object)||(v[key] as unknown[]).length>20000)throw Error('Malformed or oversized '+key+' collection.');
 const nodes=v.nodes as Obj[],obligations=v.obligations as Obj[];
 if(nodes.some(n=>typeof n.id!=='string')||new Set(nodes.map(n=>n.id)).size!==nodes.length||obligations.some(o=>typeof o.id!=='string'||!dispositions.includes(String(o.disposition))||typeof o.selected!=='boolean'))throw Error('Invalid impact node identity or obligation disposition.');
 if(!Array.isArray(v.selection.selectedIds)||!Array.isArray(v.selection.omitted)||!Array.isArray(v.fallbackReasons))throw Error('Selection, omissions and fallback reasons are required.');
 return v as unknown as Impact;
}
const Details=({label,value}:{label:string;value:unknown})=><div><dt>{label}</dt><dd><pre>{display(value)}</pre></dd></div>;
function List({items}:{items:unknown[]}){return items.length?<ul>{items.map((item,i)=><li key={i}><pre>{display(item)}</pre></li>)}</ul>:<p className="workspace-empty">None reported.</p>}
export default function ReleaseImpactPanel({signedIn,authUnavailable=false}:{signedIn:boolean;authUnavailable?:boolean}){
 const [base,setBase]=useState(''),[candidate,setCandidate]=useState(''),[obligations,setObligations]=useState(''),[candidateObligations,setCandidateObligations]=useState('');
 const [mode,setMode]=useState('full'),[selectedIds,setSelectedIds]=useState(''),[report,setReport]=useState<Impact|null>(null),[origin,setOrigin]=useState(''),[stale,setStale]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [filter,setFilter]=useState('all'),[selected,setSelected]=useState(''),[nodeFilter,setNodeFilter]=useState('all'),[nodeId,setNodeId]=useState('');const epoch=useRef(0),focus=useRef<HTMLHeadingElement>(null),nodeFocus=useRef<HTMLElement>(null),request=useRef<AbortController|null>(null);
 useEffect(()=>{if(report){focus.current?.focus({preventScroll:true});focus.current?.scrollIntoView({block:'start',behavior:'instant'})}},[report]);
 useEffect(()=>{if(nodeId){nodeFocus.current?.focus({preventScroll:true});nodeFocus.current?.scrollIntoView({block:'start',behavior:'instant'})}},[nodeId]);
 function invalidate(){epoch.current++;request.current?.abort();setBusy(false);setError('');if(report)setStale(true)}
 function accept(data:unknown,source:string,ticket:number){const next=parseReport(data);if(ticket!==epoch.current)return;setReport(next);setOrigin(source);setStale(false);setFilter('all');setNodeFilter('all');setNodeId('');setSelected(String(next.obligations.find(o=>o.selected)?.id??next.obligations[0]?.id??''));}
 async function importFile(file:File|undefined){
  if(!file)return;invalidate();const ticket=epoch.current;setReport(null);setError('');setBusy(true);
  try{if(file.size>2*1024*1024)throw Error('Report exceeds the 2 MiB browser preview limit.');accept(JSON.parse(await file.text()),'Imported local artifact: '+file.name,ticket)}
  catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:'Could not read impact report.')}
  finally{if(ticket===epoch.current){request.current=null;setBusy(false)}}
 }
 async function analyze(){
  invalidate();const ticket=epoch.current;const controller=new AbortController();request.current=controller;setBusy(true);setError('');
  try{
   if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base.trim())||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidate.trim())||base.trim()===candidate.trim())throw Error('Enter two different immutable 40- or 64-character revision hashes.');
   const parsed=JSON.parse(obligations);if(!Array.isArray(parsed)||!parsed.every(object))throw Error('Enter a JSON array of reviewed obligation definitions.');
   const proposed=candidateObligations.trim()?JSON.parse(candidateObligations):undefined;if(proposed!==undefined&&(!Array.isArray(proposed)||!proposed.every(object)))throw Error('Candidate obligations must be a JSON array.');
   const response=await fetch('/api/workspace/release-impact',{method:'POST',headers:{'content-type':'application/json'},signal:controller.signal,body:JSON.stringify({baseRevision:base.trim(),candidateRevision:candidate.trim(),obligations:parsed,mode,...(mode==='selected'?{selectedIds:selectedIds.split(/[\n,]/).map(s=>s.trim()).filter(Boolean)}:{}),...(proposed?{candidateObligations:proposed}:{})})});
   const data=await response.json().catch(()=>null);if(!response.ok)throw Error('Analysis unavailable ('+response.status+'). '+(typeof data?.message==='string'?data.message:'Verify local repository configuration and workspace permission.'));
   accept(data?.report??data,'Current server analysis',ticket);
  }catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:'Analysis unavailable.')}
  finally{if(ticket===epoch.current){request.current=null;setBusy(false)}}
 }
 const chosen=report?.obligations.find(x=>x.id===selected);const node=report?.nodes.find(x=>x.id===nodeId);const nodesById=new Map(report?.nodes.map(n=>[String(n.id),n])??[]);
 return <section className="section-block" id="release-impact" aria-labelledby="impact-heading">
 <header className="section-heading"><div><div className="overline">06 / Release impact</div><h2 id="impact-heading">Know what changed. Know what to test.</h2></div><p>Trace source changes to reviewed promises and inspect conservative experiment selection. Static impact is not a runtime verdict, and omitted obligations are not evaluated.</p></header>
 <div className="workspace-card impact-card">
 <h3>Analyze two exact revisions</h3>
 <p className="workspace-empty">Use the explicitly configured local repository as a signed-in engineer, or import an actual CLI impact report. This workflow never executes the target application, establishes durable state, or publishes a check.</p>
 {signedIn?<form className="impact-form" onSubmit={e=>{e.preventDefault();void analyze()}}>
 <div className="impact-fields"><label>Base revision<input value={base} maxLength={128} onChange={e=>{invalidate();setBase(e.target.value)}} required autoComplete="off"/></label><label>Candidate revision<input value={candidate} maxLength={128} onChange={e=>{invalidate();setCandidate(e.target.value)}} required autoComplete="off"/></label></div>
 <p className="workspace-empty">Use immutable 40- or 64-character revision hashes. Each obligation definition includes id, wording, operation (for example POST /checkout), sourcePaths (reviewed repository-relative paths), reviewedRevision, and optional verificationHistory. Static source links do not replace reviewed runtime evidence.</p><label>Reviewed obligation definitions (JSON array)<textarea value={obligations} onChange={e=>{invalidate();setObligations(e.target.value)}} rows={4} required spellCheck={false}/></label>
 <details><summary>Candidate obligation definitions (when different)</summary><label>Candidate obligation definitions (JSON array)<textarea value={candidateObligations} onChange={e=>{invalidate();setCandidateObligations(e.target.value)}} rows={4} spellCheck={false}/></label></details>
 <label>Experiment selection<select value={mode} onChange={e=>{invalidate();setMode(e.target.value)}}><option value="full">Full conservative verification</option><option value="selected">Explicit obligation IDs</option><option value="impact">Affected obligations, with safe fallback</option></select></label>
 {mode==='selected'&&<label>Requested obligation IDs (comma-separated)<textarea value={selectedIds} rows={2} onChange={e=>{invalidate();setSelectedIds(e.target.value)}} required/></label>}
 <div className="workspace-actions"><button className="secondary-button" disabled={busy} type="submit">Analyze impact</button>{busy&&<button type="button" className="secondary-button" onClick={()=>{invalidate();setError('Stopped waiting. Analysis may finish on the server; no new report is accepted. This is not rollback.')}}>Stop waiting for analysis</button>}</div>
 </form>:<p className="workspace-empty">{authUnavailable?'Local-repository analysis requires a configured operator workspace. You can inspect a local CLI report anonymously without sending it anywhere.':'Sign in for local-repository analysis. You can inspect a report anonymously without sending it anywhere.'}</p>}
 <label className="workspace-form">Local release-impact report (JSON)<input type="file" accept=".json,application/json" onChange={e=>{const file=e.target.files?.[0];e.currentTarget.value='';void importFile(file)}}/></label>
 {busy&&<p role="status">Analyzing or reading report…</p>}{error&&<p role="alert" className="workspace-notice">{error}</p>}
 {!report&&!busy&&!error&&<p className="workspace-empty">No release-impact report loaded. No obligations have been evaluated here.</p>}
 {report&&<div className="impact-result" aria-busy={busy}>
 <h3 tabIndex={-1} ref={focus}>Release impact report</h3>
 <p role="status" className="subtle-box"><strong>{stale?'Historical report — inputs changed or request stopped':origin}</strong><br/>{origin.startsWith('Imported')?'Local user-supplied artifact; not independently authenticated by this browser.':'Server-produced source analysis; not a runtime verification.'} No selected or omitted obligation receives a verdict from this report.</p>
 
 <div className="impact-summary">{dispositions.map(d=><button type="button" key={d} className="secondary-button" aria-pressed={filter===d} onClick={()=>setFilter(filter===d?'all':d)}><strong>{report.obligations.filter(o=>o.disposition===d).length}</strong> {d}</button>)}</div>
 <dl className="impact-revisions"><Details label="Exact base revision" value={report.baseRevision}/><Details label="Exact candidate revision" value={report.candidateRevision}/></dl><dl><Details label="Requested mode" value={report.selection.requestedMode}/><Details label="Effective mode" value={report.selection.effectiveMode}/><Details label="Selected obligation IDs" value={report.selection.selectedIds}/></dl>
 <details><summary>Selection fallback reasons ({values(report.fallbackReasons).length})</summary><List items={values(report.fallbackReasons)}/></details>
 <details><summary>Omitted obligations — not evaluated ({values(report.selection.omitted).length})</summary><List items={values(report.selection.omitted)}/></details>
 <h4>Obligations and causal paths</h4><label className="impact-filter">Filter obligations<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All obligations</option>{dispositions.map(d=><option key={d}>{d}</option>)}<option value="selected">Selected</option><option value="omitted">Omitted (not evaluated)</option></select></label>
 <ul className="impact-list">{report.obligations.filter(o=>filter==='all'||o.disposition===filter||filter==='selected'&&o.selected||filter==='omitted'&&!o.selected).map(o=><li key={String(o.id)}><button type="button" className="secondary-button" aria-pressed={o.id===selected} onClick={()=>setSelected(String(o.id))}><span>{display(o.wording??o.id)}</span><small>{display(o.disposition)} · {o.selected?'Selected for experiment':'Not evaluated'}</small></button></li>)}</ul>
 {chosen&&<article className="impact-inspector" aria-label="Selected obligation"><h4>{display(chosen.wording??chosen.id)}</h4><p><strong>{display(chosen.disposition)}</strong> · {chosen.selected?'Selected, not yet verified':'Omitted — not evaluated'}</p><dl><Details label="Obligation ID / operation" value={{id:chosen.id,operation:chosen.operation}}/><Details label="Why this disposition" value={chosen.reason}/><Details label="Historical verification references (not a current verdict)" value={chosen.verificationHistory}/><Details label="Remaining uncertainty" value={chosen.remainingUncertainty}/><Details label="Recommended verification" value={chosen.recommendedVerification}/></dl>
 <h5>Reported causal paths</h5>{!values(chosen.paths).length&&<p className="workspace-empty">No causal path supplied. Missing links remain unknown.</p>}{values(chosen.paths).map((path,i)=><ol className="impact-path" key={i}>{values(path).map((id,j)=>{const n=nodesById.get(String(id));return <li key={j}><button type="button" className="secondary-button" onClick={()=>setNodeId(String(id))}>{display(n?.label??id)} <small>{display(n?.classification??'UNKNOWN')}</small></button></li>})}</ol>)}</article>}
 <h4>Changed files ({report.changes.length})</h4><details><summary>Inspect changed files and symbols</summary><List items={report.changes}/></details>
 <h4>Evidence graph · accessible node and edge list</h4><label className="impact-filter">Filter graph classification<select value={nodeFilter} onChange={e=>setNodeFilter(e.target.value)}><option value="all">All classifications</option>{classes.map(c=><option key={c}>{c}</option>)}</select></label>
 <p className="workspace-empty">Source classifications describe reported provenance, not a fresh runtime verdict. STALE and UNKNOWN cannot establish current correctness.</p>
 <ul className="impact-list">{report.nodes.filter(n=>nodeFilter==='all'||n.classification===nodeFilter).map(n=><li key={String(n.id)}><button type="button" className="secondary-button" aria-pressed={n.id===nodeId} onClick={()=>setNodeId(String(n.id))}><span>{display(n.label??n.id)}</span><small>{display(n.classification??'UNKNOWN')}</small></button></li>)}</ul>
 {nodeId&&<article className="impact-inspector" aria-label="Selected graph node" tabIndex={-1} ref={nodeFocus}><h4>{display(node?.label??nodeId)}</h4><dl><Details label="Classification" value={node?.classification??'UNKNOWN'}/><Details label="Source location" value={{file:node?.file??null,line:node?.line??null}}/></dl><h5>Reported connected edges</h5><List items={rows(report.edges).filter(e=>e.from===nodeId||e.to===nodeId)}/></article>}
 <details><summary>All reported edges ({report.edges.length})</summary><List items={report.edges}/></details>
 <button type="button" className="secondary-button" onClick={()=>{invalidate();setReport(null);setOrigin('');setStale(false)}}>Clear impact report</button>
 </div>}
 </div></section>
}
