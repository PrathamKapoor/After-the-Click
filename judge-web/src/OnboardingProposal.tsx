export type ProposalField={value:unknown;status:'STATIC'|'INFERRED'|'UNKNOWN';provenance:{file:string;line:number;sha256:string}[];explanation:string};
export interface OnboardingProposalData {version:1;revisionDigest:string;reviewState:'draft';fields:Record<string,ProposalField>;interactions:{method:string;path:string;status:string;provenance:{file:string;line:number;sha256:string}[];explanation:string}[];missingPrerequisites:{field:string;message:string}[];bindingDraft:{revisionDigest:string;startupManifest:string|null;readinessCheck:string|null;authorizedEndpoints:string|null;collectorConfig:string|null;consent:false};editable:true}
export function matchingProposal(raw:unknown,revision:string|null):OnboardingProposalData|null {
 if(!raw||typeof raw!=='object'||!revision)return null;const x=raw as Partial<OnboardingProposalData>;
 return x.version===1&&x.reviewState==='draft'&&x.revisionDigest===revision&&x.editable===true&&x.bindingDraft?.revisionDigest===revision&&x.bindingDraft?.consent===false&&x.fields&&typeof x.fields==='object'&&Array.isArray(x.interactions)&&Array.isArray(x.missingPrerequisites)?x as OnboardingProposalData:null;
}
const human=(v:unknown)=>v===null||v===undefined?'Not proposed':typeof v==='string'?v:JSON.stringify(v);
const pretty=(k:string)=>k.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase());
export default function OnboardingProposal({proposal,onApply,canEdit}:{proposal:OnboardingProposalData|null;onApply:(p:OnboardingProposalData)=>void;canEdit:boolean}){
 if(!proposal)return <p className="workspace-empty">No automatic proposal is recorded for this revision. Import supported source to generate a draft, or configure the experiment manually.</p>;
 return <section className="proposal-block" aria-label="Automatic configuration proposal">
 <h4>Source-derived configuration draft</h4><p className="workspace-empty">These are static or inferred source facts, not runtime evidence. Nothing has been authorized or executed. Review source locations and resolve missing prerequisites before continuing.</p>
 <div className="proposal-actions"><button type="button" className="secondary-button" disabled={!canEdit} onClick={()=>onApply(proposal)}>Use editable proposal</button><small>Copies known values into the form; does not approve them.</small></div>
 {proposal.missingPrerequisites.length>0&&<div className="subtle-box"><strong>Needs your input</strong><ul>{proposal.missingPrerequisites.map((x,i)=><li key={i}>{pretty(x.field)}: {x.message}</li>)}</ul></div>}
 <details><summary>Proposed values and source provenance ({Object.keys(proposal.fields).length})</summary><dl className="proposal-values">{Object.entries(proposal.fields).map(([key,x])=><div key={key}><dt>{pretty(key)} <span className="workspace-state">{x.status}</span></dt><dd><code>{human(x.value)}</code><p>{x.explanation}</p>{x.provenance?.length>0&&<ul>{x.provenance.map((p,i)=><li key={i}>{p.file}:{p.line} · SHA-256 {p.sha256?.slice(0,12)}…</li>)}</ul>}</dd></div>)}</dl></details>
 <details><summary>Discovered interactions ({proposal.interactions.length})</summary><ul>{proposal.interactions.map((x,i)=><li key={i}><strong>{x.method} {x.path}</strong> · {x.status}<p>{x.explanation}</p>{x.provenance?.map((p,j)=><code key={j}>{p.file}:{p.line} </code>)}</li>)}</ul></details>
 </section>
}
