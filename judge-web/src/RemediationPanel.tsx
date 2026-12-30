import {useState} from 'react';

type JsonRecord=Record<string,unknown>;
type Remediation={schemaVersion:1;status:string;original:JsonRecord&{affected:JsonRecord[]};proposal:JsonRecord;reverification:JsonRecord;limitations:unknown[]}
const object=(x:unknown):x is JsonRecord=>!!x&&typeof x==='object'&&!Array.isArray(x);
function parseReport(raw:unknown):Remediation{
 if(!object(raw)||raw.schemaVersion!==1||!['verified-in-tested-scope','unresolved'].includes(String(raw.status))||!object(raw.original)||!object(raw.proposal)||!object(raw.reverification)||!Array.isArray(raw.limitations))throw new Error('Unsupported remediation report. Choose a version 1 report produced by the local remediation workflow.');
 if(!Array.isArray(raw.original.affected)||raw.original.affected.length>100||!raw.original.affected.every(object)||!object(raw.original.revisions)||typeof raw.original.receiptDigest!=='string')throw new Error('Original revision, receipt and affected obligations are required.');
 return raw as unknown as Remediation
}
const text=(v:unknown)=>v===null||v===undefined?'Not supplied':typeof v==='string'?v:typeof v==='number'||typeof v==='boolean'?String(v):JSON.stringify(v,null,2);
function Detail({label,value}:{label:string;value:unknown}){return <div><dt>{label}</dt><dd><pre>{text(value)}</pre></dd></div>}
export default function RemediationPanel(){
 const [report,setReport]=useState<Remediation|null>(null);const [error,setError]=useState('');const [filename,setFilename]=useState('');
 async function read(file:File|undefined){
  setReport(null);setError('');setFilename('');
  if(!file)return;
  if(file.size>1024*1024){setError('Report exceeds the 1 MiB browser preview limit.');return}
  try{const parsed=parseReport(JSON.parse(await file.text()));setReport(parsed);setFilename(file.name)}catch(e){setError(e instanceof Error?e.message:'Could not read report')}
 }
 return <section className="section-block" id="remediation" aria-labelledby="remediation-heading">
 <header className="section-heading"><div><div className="overline">05 / Explain · correct · verify again</div><h2 id="remediation-heading">Review remediation evidence.</h2></div><p>Inspect a local release-verification remediation report. The report stays in this browser; no source is changed, no code is executed and no report content is sent to the server.</p></header>
 <div className="workspace-card remediation-card">
 <h3>Continuous verification and verified remediation</h3><p className="workspace-empty">Generate the report using the repository's local release gate and remediation workflow. Compare original failure, proposed correction and separate correction and control receipts. Hosted PR checks require authenticated publication; a local report is not a hosted check.</p>
 <label className="workspace-form">Local remediation report (JSON)<input type="file" accept=".json,application/json" onChange={e=>{const file=e.target.files?.[0];e.currentTarget.value='';void read(file)}}/></label>
 {error&&<p role="alert" className="workspace-notice">{error}</p>}
 {!report&&!error&&<p className="workspace-empty">No remediation report selected. A proposed correction remains a hypothesis until the original experiment and negative controls have run.</p>}
 {report&&<div className="remediation-detail">
 <p role="status" className="subtle-box"><strong>Imported report: {filename}</strong><br/>Reported status: {report.status==='verified-in-tested-scope'?'Verified in tested scope':'Unresolved'}. This is a local artifact supplied by the user, not a fresh or independently authenticated browser result. Verify the receipts and exact revisions with the CLI.</p>
 <h4>Original contradiction</h4><dl><Detail label="Original receipt" value={report.original.receiptDigest}/><Detail label="Revisions" value={report.original.revisions}/></dl>
 {report.original.affected.map((a,i)=><article className="workspace-card" key={i}><h4>{text(a.promise??a.obligationId)}</h4><dl><Detail label="Reviewed obligation" value={a.obligationId}/><Detail label="Expected" value={a.expected}/><Detail label="Reference status" value={a.baselineStatus}/><Detail label="Candidate status" value={a.candidateStatus}/><Detail label="Authoritative witness references" value={a.witnesses}/><Detail label="Source locations" value={a.sourceLocations}/></dl></article>)}
 <h4>Proposed correction · unverified hypothesis</h4><dl><Detail label="Possible cause" value={report.proposal.hypothesis}/><Detail label="Source locations" value={report.proposal.sourceLocations}/><Detail label="Proposed patch digest" value={report.proposal.patchDigest}/><Detail label="Regression test candidate" value={report.proposal.regressionTest}/><Detail label="Reviewed correction revision" value={report.proposal.reviewedCorrectionRevision}/></dl>
 <h4>Reverification and negative controls</h4><dl><Detail label="Correction result" value={report.reverification.correction}/><Detail label="Negative control" value={report.reverification.control}/><Detail label="Withheld evidence control" value={report.reverification.withheld}/></dl>
 <ul>{report.limitations.map((l,i)=><li key={i}>{text(l)}</li>)}</ul>
 <button type="button" className="secondary-button" onClick={()=>{setReport(null);setFilename('');setError('')}}>Clear report</button>
 </div>}
 </div></section>
}
