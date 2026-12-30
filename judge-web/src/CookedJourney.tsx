/// <reference types="vite/client" />
import {useEffect, useRef, useState} from 'react';

// No compiled anchor => no accepted data. The recording producer writes this
// source alongside the captured bytes, so replacing only the static URL fails.
const anchors=import.meta.glob<{cookedJourneySha256:string}>('./cookedJourneyAnchor.ts',{eager:true});
const anchor=anchors['./cookedJourneyAnchor.ts']?.cookedJourneySha256;
type Ticket={id:string;totalRupees:number};
type CaseId='A'|'B'|'C'|'D';
type Verdict='supported'|'contradicted'|'unresolved';
type Case={id:CaseId;label:string;verdict:Verdict;runId:string;correlation:string;sourceDigest:string;sourceRevision:string;terminalRead:null|{collector:string};repair:null|{before:string;after:string};unaffectedControl?:{correlation:string;before:number;after:number;id:string;originalIdsUnchanged:boolean;stateDigest:string};before:number|null;after:number|null;attempts:{phase:string;visible:string;requestDigest:string}[];records:Ticket[];ledger:null|{simulated:true;unit:'INR';rows:{id:string;ticketId:string;amountRupees:number}[];totalRupees:number};receiptDigest:string;reason:string;elapsedMs:number};
type Journey={schema:string;mode:string;synthetic:true;sourceRevision:string;runId:string;createdAt:string;cases:Case[];};
const ids=['A','B','C','D'] as const;
const labels:Record<CaseId,string>={A:'Reference',B:'Seeded defect',C:'Evidence withheld',D:'Isolated repair'};
const words:Record<Verdict,string>={supported:'Supported in tested scope',contradicted:'Promise contradicted',unresolved:'Cannot determine'};
const evidencePath='/evidence/cooked-journey-v1.json';
const money=(n:number)=>'₹'+new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(n);
const string=(x:unknown)=>typeof x==='string'&&x.length>0;
const count=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const digest=(x:unknown)=>typeof x==='string'&&/^[a-f\d]{64}$/.test(x);

async function readBoundedRecording(r:Response):Promise<ArrayBuffer>{
  const cap=2*1024*1024;const reader=r.body?.getReader();if(!reader)throw new Error('Recording body unavailable.');
  if(Number(r.headers.get('content-length'))>cap){await reader.cancel();throw new Error('Recording exceeds the 2 MiB limit.');}
  const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>cap){await reader.cancel();throw new Error('Recording exceeds the 2 MiB limit.');}chunks.push(chunk.value);}}
  finally{reader.releaseLock()}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}return bytes.buffer;
}

export async function decodeRecordedJourney(bytes:ArrayBuffer,pinned:string|undefined):Promise<Journey>{
  if(!digest(pinned)||bytes.byteLength>2*1024*1024)throw new Error('Recording unavailable or outside the local size boundary.');
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
  if(actual!==pinned)throw new Error('Recording does not match this frontend revision. No results displayed.');
  const j=JSON.parse(new TextDecoder().decode(bytes)) as Journey;
  if(!j||j.schema!=='atc.cooked-journey.v1'||j.mode!=='recorded-local'||j.synthetic!==true||!/^([a-f\d]{40})$/.test(j.sourceRevision)||!string(j.runId)||!string(j.createdAt)||Number.isNaN(Date.parse(j.createdAt))||!Array.isArray(j.cases)||j.cases.length!==4)throw new Error('Unrecognized Cooked recording.');
  if(new Set(j.cases.map(c=>c?.id)).size!==4||new Set(j.cases.map(c=>c?.runId)).size!==4)throw new Error('Ambiguous case identities.');
  for(const c of j.cases){
    const {receiptDigest,...body}=c;const computed=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)))),n=>n.toString(16).padStart(2,'0')).join('');
    if(receiptDigest!==computed||c.sourceRevision!==j.sourceRevision)throw new Error('Case receipt or source binding disagrees.');
    if(!c||!ids.includes(c.id)||!Object.hasOwn(words,c.verdict)||!string(c.runId)||!string(c.correlation)||!digest(c.sourceDigest)||!digest(c.receiptDigest)||!string(c.reason)||!Array.isArray(c.records)||!Array.isArray(c.attempts)||c.attempts.length!==2||c.attempts[0]?.phase!=='initial'||c.attempts[1]?.phase!=='retry'||!digest(c.attempts[0]?.requestDigest)||c.attempts[0]?.requestDigest!==c.attempts[1]?.requestDigest||!c.attempts.every(a=>a&&['initial','retry'].includes(a.phase)&&['response-lost','success'].includes(a.visible)))throw new Error('Malformed case or receipt binding.');
    if(c.before===null||c.after===null){if(c.before!==null||c.after!==null||c.verdict!=='unresolved'||c.records.length||c.ledger!==null||c.terminalRead!==null)throw new Error('Missing records cannot imply an outcome.');}
    else if(!c.terminalRead||!string(c.terminalRead.collector)||!count(c.before)||!count(c.after)||c.records.length!==c.after||!c.records.every(r=>string(r.id)&&count(r.totalRupees))||new Set(c.records.map(r=>r.id)).size!==c.records.length)throw new Error('Ticket counts and recorded identities disagree.');
    if(c.ledger!==null){const l=c.ledger;if(!l||l.simulated!==true||l.unit!=='INR'||!Array.isArray(l.rows)||!count(l.totalRupees)||!l.rows.every(r=>string(r.id)&&count(r.amountRupees)&&c.records.some(t=>t.id===r.ticketId))||new Set(l.rows.map(r=>r.id)).size!==l.rows.length||l.rows.reduce((n,r)=>n+r.amountRupees,0)!==l.totalRupees)throw new Error('Independent simulated ledger is inconsistent.');}
  }
  const authentic=j.cases.find(c=>c.id==='A')!,original=j.cases.find(c=>c.id==='B')!,withheld=j.cases.find(c=>c.id==='C')!,fixed=j.cases.find(c=>c.id==='D')!;
  if(original.sourceDigest!==withheld.sourceDigest||authentic.sourceDigest!==fixed.sourceDigest||!fixed.repair||fixed.repair.before!==original.sourceDigest||fixed.repair.after!==fixed.sourceDigest||fixed.repair.before===fixed.repair.after||!fixed.unaffectedControl||fixed.unaffectedControl.originalIdsUnchanged!==true||!count(fixed.unaffectedControl.before)||!count(fixed.unaffectedControl.after)||fixed.unaffectedControl.correlation===fixed.correlation)throw new Error('Repair is not tied to the original defect and separate control.');
  return j;
}

export default function CookedJourney(){
  const [j,setJ]=useState<Journey|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[id,setId]=useState<CaseId>('B');
  const [loading,setLoading]=useState(false);
  const [download,setDownload]=useState('');
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    if(!attempt)return;
    const ctl=new AbortController();let active=true;let objectUrl='';const timeout=setTimeout(()=>ctl.abort(),10000);
    setJ(null);setError('');setDownload('');setLoading(true);
    (async()=>{if(!anchor)throw new Error('This build has no pinned Cooked recording.');const r=await fetch(evidencePath,{signal:ctl.signal,cache:'no-store'});if(!r.ok)throw new Error('Recorded case evidence unavailable.');const bytes=await readBoundedRecording(r);const data=await decodeRecordedJourney(bytes,anchor);if(active){objectUrl=URL.createObjectURL(new Blob([bytes],{type:'application/json'}));setDownload(objectUrl);setJ(data);setId('B');}})().catch(e=>{if(active)setError(ctl.signal.aborted?'The recording timed out. Try loading it again.':e instanceof Error?e.message:'Recording could not be verified.');}).finally(()=>{clearTimeout(timeout);if(active)setLoading(false)});
    return()=>{active=false;clearTimeout(timeout);ctl.abort();if(objectUrl)URL.revokeObjectURL(objectUrl)};
  },[attempt]);
  useEffect(()=>{if(j)heading.current?.focus({preventScroll:true})},[j]);
  const selected=j?.cases.find(c=>c.id===id);
  return <section id="cooked-journey" tabIndex={-1} className="section-block cooked-journey" aria-labelledby="cooked-journey-heading">
    <header className="section-heading"><div><span className="overline">Evidence casebook / Recorded Cooked</span><h2 id="cooked-journey-heading">Would you retry a ₹699 order?</h2></div><p>One synthetic pickup order, a lost response and a retry. Inspect the recorded local Cooked sessions and separately simulated ledger. No real money moves. Separate from the live Workshop above and native Cooked local runner below.</p></header>
    <div className="journey-surface">
      <div className="journey-label"><span className="overline">Recorded · local Cooked</span><span>Not a live order · simulated INR ledger</span></div>
      {!j&&<><h3>Compare the defect with its repair.</h3><p>Load the four recorded cases to see what the customer saw, what persisted and what the evidence cannot tell you. The live Workshop above is a separate experiment.</p>
        <button type="button" className="secondary-button" onClick={()=>setAttempt(n=>n+1)} disabled={loading}>{loading?'Checking recording…':error?'Retry recorded casebook':'Open recorded Cooked cases'}</button></>}
      {error&&<p role="alert" className="error-message">{error}</p>}
      {j&&selected&&<><h3 ref={heading} tabIndex={-1}>Casebook: four isolated runs</h3><div className="journey-tabs" role="group" aria-label="Choose a recorded Cooked case">{ids.map(k=><button type="button" key={k} aria-pressed={id===k} onClick={()=>setId(k)}><small>CASE {k}</small>{labels[k]}</button>)}</div>
        <div className="journey-detail" aria-live="polite" aria-atomic="true"><div className="overline">Case {id} / {labels[id]}</div><h4>{words[selected.verdict]}</h4><p>{selected.reason}</p>
        <div className="journey-metrics"><div><small>Customer view</small><strong>{selected.attempts.map(a=>a.visible==='response-lost'?'Lost response':'Success').join(' → ')||'Not observed'}</strong></div><div><small>Scoped pickup tickets</small><strong>{selected.after===null?'Unknown':selected.after}</strong><span>{selected.before===null?'Readback withheld':'Before: '+selected.before+' · after retry: '+selected.after}</span></div><div><small>Simulated charge ledger</small><strong>{selected.ledger?money(selected.ledger.totalRupees):'Unknown'}</strong><span>{selected.ledger?selected.ledger.rows.length+' recorded row(s) · simulated ledger · not a payment':'No independent amount shown'}</span></div></div>
        <details><summary>Inspect case receipt and records</summary><dl><dt>Cooked source revision</dt><dd><code>{j.sourceRevision}</code></dd><dt>Case source digest</dt><dd><code>{selected.sourceDigest}</code></dd><dt>Run / correlation</dt><dd><code>{selected.runId} / {selected.correlation}</code></dd><dt>Receipt digest</dt><dd><code>{selected.receiptDigest}</code></dd><dt>Terminal collector</dt><dd>{selected.terminalRead?.collector??'Not supplied; final outcome unknown'}</dd><dt>Local capture</dt><dd>{j.createdAt}</dd></dl>
        <p>In Cooked, a stored pickup ticket is the order record. These are not two independent records.</p>
        {selected.records.length>0&&<ul>{selected.records.map(r=><li key={r.id}>Ticket <code>{r.id}</code> · synthetic order value {money(r.totalRupees)}</li>)}</ul>}
        {selected.ledger&&<ul>{selected.ledger.rows.map(r=><li key={r.id}>Simulated ledger row <code>{r.id}</code> · {money(r.amountRupees)}</li>)}</ul>}</details></div>
        <details className="journey-diff"><summary>Compare original defect and isolated repair</summary><p>Each column is a separate captured run. The original receipt remains available. These results do not certify production or authorize a real retry.</p>
        <table className="judge-lanes-table"><caption className="sr-only">Recorded original defect and repair comparison</caption><thead><tr><th scope="col">Observation</th><th scope="col">B / Defect</th><th scope="col">D / Repair</th></tr></thead><tbody>{['Pickup tickets','Simulated charge ledger (INR, not a payment)','Finding'].map((title,i)=><tr key={title}><th scope="row">{title}</th>{(['B','D'] as const).map(k=>{const c=j.cases.find(x=>x.id===k)!;return <td key={k}>{i===0?(c.after??'Unknown'):i===1?(c.ledger?money(c.ledger.totalRupees)+' (simulated)':'Unknown'):words[c.verdict]}</td>})}</tr>)}</tbody></table></details>
        {id==='D'&&selected.unaffectedControl&&<aside className="judge-recommendation"><strong>Unaffected control</strong><p>A different synthetic owner went from {selected.unaffectedControl.before} to {selected.unaffectedControl.after} scoped ticket(s). The original ticket identities stayed unchanged in this run.</p></aside>}
        <p className="micro">To run fresh, use <code>scripts/cooked-judge-journey.mjs</code> with the pinned, approved local Cooked checkout. The hosted browser cannot start arbitrary application code.</p>
        <a href={download} download="cooked-journey-v1.json">Download the recorded casebook JSON</a><p className="micro">Matched the asset digest pinned by this frontend. A matching digest does not authenticate an external authority or report current live state.</p>
      </>}
      <details className="journey-local"><summary>Native Cooked: run fresh on your own machine (local only)</summary><p>This native Cooked setup is separate from both the live Workshop and the recorded casebook above. With the verified prepared Cooked snapshot and its pinned Node 24.21.0 runtime, run:</p><pre><code>{'node scripts/serve-local-cooked.mjs "PATH_TO_VERIFIED_PREPARED_COOKED" "NEW_PRIVATE_STATE_DIRECTORY"'}</code></pre><p>Open the loopback URL printed in that terminal. Start the four fresh cases there; the server supplies new scoped run IDs. Nothing here sends code, starts a payment, or launches that runner for you.</p></details>
    </div>
  </section>
}
