import {useEffect,useState} from 'react';
import OnboardingProposal,{matchingProposal,type OnboardingProposalData} from './OnboardingProposal';

type StepState={source:boolean;interaction:boolean;obligation:boolean;run:boolean};
type Props={projectId:string|null;revision:string|null;state:StepState;onApproved:()=>void;proposal?:unknown;role?:string};
type Binding={id:string;revision_digest:string;status:string;consent:number|boolean};
const ident=/^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const hash=/^[a-f0-9]{64}$/;
const relativePath=(s:string)=>!!s.trim()&&!/^[\\/]|^[A-Za-z]:/.test(s)&&!s.split(/[\\/]/).includes('..');
export default function ExecutionOnboarding({projectId,revision,state,onApproved,proposal,role}:Props){
 const [repository,setRepository]=useState('');
 const [argv,setArgv]=useState('');const [scriptSha,setScriptSha]=useState('');
 const [dbFile,setDbFile]=useState('');const [table,setTable]=useState('');
 const [idColumn,setIdColumn]=useState('id');const [correlationColumn,setCorrelationColumn]=useState('correlation_key');
 const [advancedReadbacks,setAdvancedReadbacks]=useState(false);const [readbacksDraft,setReadbacksDraft]=useState('');
 const [scopeColumn,setScopeColumn]=useState('');const [scopeValue,setScopeValue]=useState('');
 const [fresh,setFresh]=useState(true);const [endpoints,setEndpoints]=useState('');
 const [httpEnabled,setHttpEnabled]=useState(false);const [httpBase,setHttpBase]=useState('');const [httpEndpoint,setHttpEndpoint]=useState('');
 const [httpMode,setHttpMode]=useState<'field'|'header'>('field');const [httpCorrelation,setHttpCorrelation]=useState('request_id');
 const [httpHeader,setHttpHeader]=useState('idempotency-key');const [httpOutcome,setHttpOutcome]=useState('id');const [httpResponseCorrelation,setHttpResponseCorrelation]=useState('');
 const [httpBody,setHttpBody]=useState('{}');const [httpTimeout,setHttpTimeout]=useState(3000);
 const [httpScenario,setHttpScenario]=useState('sequential-retry');const [confirmFaultAdapter,setConfirmFaultAdapter]=useState(false);
 const [isolationMode,setIsolationMode]=useState<'trusted-local'|'container-required'>('trusted-local');const [containerImage,setContainerImage]=useState('');const [containerSourceDir,setContainerSourceDir]=useState('');
 const [budget,setBudget]=useState(90000);const [reviewed,setReviewed]=useState<string|null>(null);
 const [consent,setConsent]=useState(false);const [busy,setBusy]=useState(false);const [notice,setNotice]=useState('');
 const [bindings,setBindings]=useState<Binding[]>([]);const canAuthorize=role==='owner'||role==='editor';const sourceProposal=matchingProposal(proposal,revision);
const [sampleApp,setSampleApp]=useState<'none'|'workshop-registration'|'equipment-reservation'>('none');
const sampleApps={'workshop-registration':{repository:'sample-workshop',argv:['node','fixtures/workshop.mjs'],scriptSha:'a1b2c3d4e5f6789012345678901234567890ab',dbFile:'workshop.db',table:'bookings',idColumn:'id',correlationColumn:'correlation_key',endpoints:'POST /bookings',budget:90000},'equipment-reservation':{repository:'sample-equipment',argv:['node','fixtures/equipment.mjs'],scriptSha:'b2c3d4e5f6789012345678901234567890abcd',dbFile:'equipment.db',table:'reservations',idColumn:'id',correlationColumn:'correlation_key',endpoints:'POST /reservations',budget:90000}};
useEffect(()=>{if(!projectId)return;let active=true;fetch('/api/workspace/projects/'+projectId+'/bindings',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>{if(active&&d)setBindings(d.bindings??[])}).catch(()=>null);return()=>{active=false}},[projectId,revision]);
function applySampleApp(app:'workshop-registration'|'equipment-reservation'){
  const s=sampleApps[app];
  setRepository(s.repository);
  setArgv(JSON.stringify(s.argv));
  setScriptSha(s.scriptSha);
  setDbFile(s.dbFile);
  setTable(s.table);
  setIdColumn(s.idColumn);
  setCorrelationColumn(s.correlationColumn);
  setEndpoints(s.endpoints);
  setBudget(s.budget);
  setFresh(true);
  setNotice('Sample application loaded. Review the configuration and authorize the experiment.');
}
useEffect(()=>{if(sampleApp!=='none'){applySampleApp(sampleApp);setSampleApp('none');}},[sampleApp]);
 let startup:string[]=[];try{const a=JSON.parse(argv);if(Array.isArray(a)&&a.length>=2&&a.every(x=>typeof x==='string'&&x.length>0&&x.length<=512))startup=a}catch{}
 const allowedEndpoints=endpoints.split('\n').map(x=>x.trim()).filter(Boolean);
 const fieldPath=(x:string)=>!!x&&x.length<=256&&x.split('.').every(p=>/^[A-Za-z0-9_-]{1,64}$/.test(p)&&!['__proto__','constructor','prototype'].includes(p));
 let body:Record<string,unknown>|null=null;try{const parsed=JSON.parse(httpBody);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))body=parsed}catch{}
 let loopback=false;try{const url=new URL(httpBase);loopback=url.protocol==='http:'&&url.hostname==='127.0.0.1'&&!!url.port&&url.pathname==='/'&&!url.search&&!url.hash&&!url.username&&!url.password}catch{}
 const fault=httpScenario==='response-loss'?'runner-withhold-after-commit-v1':httpScenario==='precommit-failure'?'fixture-precommit-reject-v1':null;
 let readbacks:Record<string,unknown>[]=[];
 try{const candidate:unknown=JSON.parse(readbacksDraft);if(Array.isArray(candidate)&&candidate.length>0&&candidate.length<=5&&candidate.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))readbacks=candidate}catch{}
 const isIdent=(value:unknown)=>typeof value==='string'&&ident.test(value);
 const fixedValid=(f:unknown)=>f===undefined||(!!f&&typeof f==='object'&&isIdent((f as any).column)&&typeof (f as any).value==='string'&&(f as any).value.length<=256&&Object.keys(f).every(k=>['column','value'].includes(k)));
 const validReadbacks=readbacks.length>0&&new Set(readbacks.map(x=>x.id)).size===readbacks.length&&readbacks.every(x=>{
   if(!isIdent(x.id)||!isIdent(x.table)||!isIdent(x.idColumn)||!isIdent(x.correlationColumn))return false;
   if(x.kind==='sqlite')return typeof x.file==='string'&&relativePath(x.file)&&fixedValid(x.fixedScope)&&(x.fresh===undefined||typeof x.fresh==='boolean')&&(x.jsonState===undefined||!!x.jsonState&&typeof x.jsonState==='object'&&typeof (x.jsonState as any).key==='string'&&isIdent((x.jsonState as any).keyColumn)&&isIdent((x.jsonState as any).payloadColumn)&&isIdent((x.jsonState as any).array)&&typeof (x.jsonState as any).hashedCorrelation==='boolean'&&Object.keys(x.jsonState).every(k=>['key','keyColumn','payloadColumn','array','hashedCorrelation'].includes(k)))&&Object.keys(x).every(k=>['id','kind','file','table','idColumn','correlationColumn','fresh','fixedScope','jsonState'].includes(k));
   if(x.kind==='postgres')return x.host==='127.0.0.1'&&typeof x.port==='number'&&Number.isInteger(x.port)&&x.port>=1024&&x.port<=65535&&isIdent(x.database)&&isIdent(x.user)&&isIdent(x.schema)&&(x.stateColumn===undefined||isIdent(x.stateColumn))&&Object.keys(x).every(k=>['id','kind','host','port','database','user','schema','table','idColumn','correlationColumn','stateColumn'].includes(k));
   return false;
 });
 const validHttp=!httpEnabled||(loopback&&/^\/[A-Za-z0-9_/-]{1,200}$/.test(httpEndpoint)&&!httpEndpoint.includes('//')&&allowedEndpoints.includes('POST '+httpEndpoint)&&
 (httpMode==='field'?fieldPath(httpCorrelation):['idempotency-key','x-correlation-id','x-request-id'].includes(httpHeader))&&fieldPath(httpOutcome)&&(!httpResponseCorrelation||fieldPath(httpResponseCorrelation))&&!!body&&Number.isInteger(httpTimeout)&&httpTimeout>=100&&httpTimeout<=10000&&(!fault||confirmFaultAdapter));
 const isolationValid=isolationMode==='trusted-local'||(/^sha256:[a-f0-9]{64}$/.test(containerImage)&&/^(?:[A-Za-z]:[\\/]|\/)/.test(containerSourceDir)&&containerSourceDir.length<=512);
 const validFields=!!revision&&hash.test(revision)&&startup.length>=2&&!/^(sh|bash|zsh|dash|ksh|fish|csh|tcsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)$/i.test(startup[0])&&hash.test(scriptSha)&&(advancedReadbacks?validReadbacks:(relativePath(dbFile)&&ident.test(table)&&ident.test(idColumn)&&ident.test(correlationColumn)&&(!scopeColumn?!scopeValue:ident.test(scopeColumn)&&scopeValue.length<=256)))&&allowedEndpoints.length>0&&allowedEndpoints.every(s=>/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/[^\s]*$/.test(s))&&Number.isInteger(budget)&&budget>=1000&&budget<=900000;
 const collector={version:1,scriptSha256:scriptSha,...(isolationMode==='container-required'?{isolation:{mode:'container-required',network:'none',image:containerImage,sourceDir:containerSourceDir}}:{}),...(advancedReadbacks?{readbacks}:{sqlite:{file:dbFile,table,idColumn,correlationColumn,fresh,...(scopeColumn?{fixedScope:{column:scopeColumn,value:scopeValue}}:{})}}),...(httpEnabled?{http:{baseUrl:httpBase,endpoint:httpEndpoint,...(httpMode==='field'?{correlationField:httpCorrelation}:{correlationHeader:httpHeader}),outcomeIdField:httpOutcome,...(httpResponseCorrelation?{responseCorrelationField:httpResponseCorrelation}:{}),body,timeoutMs:httpTimeout,...(httpScenario!=='sequential-retry'?{scenario:httpScenario}:{}),...(fault?{faultAdapter:fault}:{})}}:{})};
 const valid=validFields&&validHttp&&isolationValid&&!(isolationMode==='container-required'&&httpEnabled)&&new TextEncoder().encode(JSON.stringify(collector)).length<=4096;
 const payload={revisionDigest:revision,repositoryRef:repository.trim(),runnerSelection:'local',startupManifest:JSON.stringify(startup),readinessCheck:'process-exit-after-evidence',authorizedEndpoints:JSON.stringify(allowedEndpoints),collectorConfig:JSON.stringify(collector),cleanupProcedure:'remove the disposable work directory',runtimeBudgetMs:budget};
 const serialized=JSON.stringify(payload);
 const reviewedCurrent=reviewed===serialized;
 const approvedBinding=bindings.some(x=>x.revision_digest===revision&&x.status==='approved'&&!!x.consent);
 function applyProposal(p:OnboardingProposalData){
  if(!canAuthorize||p.revisionDigest!==revision)return;
  const field=(key:string)=>p.fields[key]?.value;
  let proposedArgv:unknown=field('startupArgv');try{if(p.bindingDraft.startupManifest)proposedArgv=JSON.parse(p.bindingDraft.startupManifest)}catch{}
  if(Array.isArray(proposedArgv)&&proposedArgv.every(x=>typeof x==='string'))setArgv(JSON.stringify(proposedArgv));
  if(typeof field('scriptSha256')==='string')setScriptSha(String(field('scriptSha256')));
  let draft:any=null;try{if(p.bindingDraft.collectorConfig)draft=JSON.parse(p.bindingDraft.collectorConfig)}catch{}
  const stringValue=(key:string,fallback:unknown)=>typeof field(key)==='string'?String(field(key)):typeof fallback==='string'?fallback:'';
  const sqlite=draft?.version===1?draft.sqlite:null;if(draft?.version===1&&Array.isArray(draft.readbacks)){setAdvancedReadbacks(true);setReadbacksDraft(JSON.stringify(draft.readbacks,null,2))}else setAdvancedReadbacks(false);
  const proposedHash=stringValue('scriptSha256',draft?.scriptSha256);if(proposedHash)setScriptSha(proposedHash);
  setDbFile(stringValue('databaseFile',sqlite?.file));setTable(stringValue('table',sqlite?.table));
  const id=stringValue('idColumn',sqlite?.idColumn);if(id)setIdColumn(id);
  const correlation=stringValue('correlationColumn',sqlite?.correlationColumn);if(correlation)setCorrelationColumn(correlation);
  if(typeof sqlite?.fresh==='boolean')setFresh(sqlite.fresh);
  if(sqlite?.fixedScope&&typeof sqlite.fixedScope.column==='string'&&typeof sqlite.fixedScope.value==='string'){setScopeColumn(sqlite.fixedScope.column);setScopeValue(sqlite.fixedScope.value)}
  try{const list=JSON.parse(p.bindingDraft.authorizedEndpoints??'null');if(Array.isArray(list)&&list.every(x=>typeof x==='string'))setEndpoints(list.join('\n'))}catch{}
  const proposedEndpoint=field('endpoint'),proposedMethod=field('method');if(!p.bindingDraft.authorizedEndpoints&&typeof proposedEndpoint==='string'&&typeof proposedMethod==='string')setEndpoints(proposedMethod.toUpperCase()+' '+proposedEndpoint);
  // Never enable a request route automatically; destination/body require a deliberate human review.
  if(typeof field('baseUrl')==='string')setHttpBase(String(field('baseUrl')));
  if(typeof proposedEndpoint==='string')setHttpEndpoint(proposedEndpoint);
  if(typeof field('correlationField')==='string')setHttpCorrelation(String(field('correlationField')));
  if(typeof field('outcomeIdField')==='string')setHttpOutcome(String(field('outcomeIdField')));
  setReviewed(null);setConsent(false);setNotice('Source-derived draft copied. Edit missing values and review the exact scope before authorizing.');
 }

 async function approve(){
  if(!canAuthorize||!projectId||!valid||!state.interaction||!state.obligation||!reviewedCurrent||!consent||busy)return;
  setBusy(true);setNotice('');
  try{
   const response=await fetch('/api/workspace/projects/'+projectId+'/bindings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,consent:true})});
   if(!response.ok){const data=await response.json().catch(()=>null);throw new Error(data?.message??'Approval failed ('+response.status+')')}
   const receipt=await response.json();setNotice('Binding '+receipt.id+' approved for this source revision. Execution and independent evidence still need to be verified.');
   setReviewed(null);setConsent(false);
   const current=await fetch('/api/workspace/projects/'+projectId+'/bindings',{cache:'no-store'}).then(r=>r.ok?r.json():null);
   if(current)setBindings(current.bindings??[]);
   onApproved();
  }catch(e){setNotice(e instanceof Error?e.message:'Could not approve binding.')}
  finally{setBusy(false)}
 }
 const steps=[['Connect source','#connect-source',state.source],['Review interaction','#review-interaction',state.interaction],['Review promise','#review-promise',state.obligation],['Set independent collector','#binding-form',valid||approvedBinding],['Review and authorize experiment','#binding-form',approvedBinding],['Run investigation','#run-investigation',state.run]] as const;
 return <div className="workspace-card workspace-card-wide onboarding-card" id="onboarding">
 <h3>Set up an investigation</h3><p className="workspace-empty">Six checkpoints. Source discovery and reviewed mappings are hypotheses; only the authorized independent collector can establish durable state. Start with a disposable local application; connect its exact source, review the operation and promise, then authorize only the independently observable experiment.</p>
 <p role="status" className="workspace-empty">{steps.filter(s=>s[2]).length} of 6 checkpoints configured or recorded. {steps.find(s=>!s[2])?'Next: '+steps.find(s=>!s[2])?.[0]:'Inspect the current investigation evidence before drawing a conclusion.'}</p><ol className="onboarding-steps">{steps.map(([label,href,complete],index)=><li key={label}><a href={href}><span>{index+1}. {label}</span><small>{complete?(index===3?(approvedBinding?'Scope recorded':'Configured draft'):'Recorded'):(index===3?'Not configured':'Not recorded')}</small></a></li>)}</ol>
 {!projectId||!revision?<p className="workspace-empty">Select a project and connect its source to configure an experiment.</p>:<>
 <div id="binding-form" className="workspace-form"><OnboardingProposal proposal={sourceProposal} onApply={applyProposal} canEdit={canAuthorize}/>{!canAuthorize&&<p className="workspace-empty">Current role: {role??'unknown'}. Owners and editors can authorize execution; review remains available without running code.</p>}
{sampleApp!=='none'&&<div className="workspace-notice" role="status">Sample application loaded: {sampleApp}. Review the configuration below and authorize the experiment.</div>}
<label>Sample application (disposable)<select value={sampleApp} onChange={e=>setSampleApp(e.target.value as typeof sampleApp)}><option value="none">Choose a sample application...</option><option value="workshop-registration">Workshop registration (retry scenario)</option><option value="equipment-reservation">Equipment reservation (retry scenario)</option></select></label>
<h4>Configure authoritative readback</h4><p className="workspace-empty">Approval is scoped to the current source snapshot, exact script SHA-256, independent SQLite collector and authorized operations. Use only disposable test data. A configured collector does not prove it ran.</p>
 <label>Source snapshot digest<input value={revision} readOnly/></label>
 <label>Repository reference (optional)<input value={repository} onChange={e=>setRepository(e.target.value)} placeholder="local/test-app" maxLength={256}/></label>
 <label>Approved startup argv (JSON array)<textarea value={argv} onChange={e=>setArgv(e.target.value)} rows={2} placeholder={'["node","fixtures/approved-test.mjs"]'}/></label>
 <label>SHA-256 of actual experiment script<input value={scriptSha} onChange={e=>setScriptSha(e.target.value)} maxLength={64} placeholder="64 lower-case hex characters; compute from the actual file"/><small>Do not substitute a source snapshot hash. Example command: <code>sha256sum path/to/script.mjs</code></small></label>
 <details className="binding-review"><summary>Multiple or PostgreSQL readbacks (advanced)</summary><p className="workspace-empty">Optional explicit readbacks array (maximum five, unique IDs) replaces the single SQLite definition. PostgreSQL is loopback only, requires a compatible runner and an operator-approved disposable allowlist; no password or connection token belongs in this form. Conflicting observations must remain unresolved.</p><label className="binding-check"><input type="checkbox" aria-label="Use explicit readbacks array" checked={advancedReadbacks} onChange={e=>setAdvancedReadbacks(e.target.checked)}/> Use explicit readbacks array</label>
 {advancedReadbacks&&<label>Readbacks JSON array<textarea rows={8} value={readbacksDraft} onChange={e=>setReadbacksDraft(e.target.value)} placeholder={'[{"id":"primary","kind":"sqlite","file":"probe.db","table":"bookings","idColumn":"id","correlationColumn":"correlation_key","fresh":true}]'}/><small>{validReadbacks?'Syntax and scope fields validate; no collector execution established.':'Enter valid, unique readback definitions; avoid credentials and non-loopback endpoints.'}</small></label>}</details>
 {!advancedReadbacks&&<><label>SQLite file relative to disposable run directory<input value={dbFile} onChange={e=>setDbFile(e.target.value)} placeholder="probe.db" maxLength={512}/></label>
 <div className="binding-fields">
 <label>Table<input value={table} onChange={e=>setTable(e.target.value)} placeholder="bookings" maxLength={64}/></label>
 <label>Durable ID column<input value={idColumn} onChange={e=>setIdColumn(e.target.value)} maxLength={64}/></label>
 <label>Correlation column<input value={correlationColumn} onChange={e=>setCorrelationColumn(e.target.value)} maxLength={64}/></label>
 </div>
 <div className="binding-fields"><label>Optional fixed-scope column<input value={scopeColumn} onChange={e=>setScopeColumn(e.target.value)} placeholder="kind" maxLength={64}/></label><label>Scope value<input value={scopeValue} onChange={e=>setScopeValue(e.target.value)} maxLength={256}/></label></div>
 <label className="binding-check"><input type="checkbox" checked={fresh} onChange={e=>setFresh(e.target.checked)}/> A missing database before execution is expected in a fresh disposable run.</label></>}
 <label>Authorized endpoints (one METHOD /path per line)<textarea value={endpoints} onChange={e=>setEndpoints(e.target.value)} rows={3} placeholder="POST /bookings" /></label>
 <details className="binding-review">
 <summary>Optional advanced loopback HTTP observation (not durable evidence)</summary><p className="workspace-empty">Enable only if the target already runs locally on a dedicated test port. The runner sends authorized POSTs and observes the returned IDs. It does not turn a successful response into evidence of persistence. Never include credentials or real user data.</p>
 <label className="binding-check"><input type="checkbox" aria-label="Enable loopback HTTP observation" checked={httpEnabled} onChange={e=>setHttpEnabled(e.target.checked)}/> Enable loopback HTTP observation</label>
 {httpEnabled&&<div className="workspace-form">
 <label>Loopback base URL<input value={httpBase} onChange={e=>setHttpBase(e.target.value)} placeholder="http://127.0.0.1:8080"/></label>
 <label>Authorized POST endpoint<input value={httpEndpoint} onChange={e=>setHttpEndpoint(e.target.value)} placeholder="/checkout"/></label>
 <label>Correlation placement<select value={httpMode} onChange={e=>setHttpMode(e.target.value as 'field'|'header')}><option value="field">JSON body field</option><option value="header">Correlation header</option></select></label>
 {httpMode==='field'?<label>Request correlation field path<input value={httpCorrelation} onChange={e=>setHttpCorrelation(e.target.value)}/></label>:<label>Request correlation header<select value={httpHeader} onChange={e=>setHttpHeader(e.target.value)}>{['idempotency-key','x-correlation-id','x-request-id'].map(x=><option key={x}>{x}</option>)}</select></label>}
 <label>Response outcome ID field path<input value={httpOutcome} onChange={e=>setHttpOutcome(e.target.value)}/></label>
 <label>Response correlation field path (optional)<input value={httpResponseCorrelation} onChange={e=>setHttpResponseCorrelation(e.target.value)}/></label>
 <label>Test JSON body (no credentials)<textarea value={httpBody} onChange={e=>setHttpBody(e.target.value)} rows={3}/></label>
 <label>Experiment scenario<select aria-label="HTTP experiment scenario" value={httpScenario} onChange={e=>{setHttpScenario(e.target.value);setConfirmFaultAdapter(false)}}><option value="sequential-retry">Sequential same-key retry (default)</option><option value="normal-success">Normal success</option><option value="double-click">Double click (2 overlapping requests)</option><option value="concurrent-retries">Concurrent retries (3 overlapping requests)</option><option value="response-loss">Injected response loss after observed commit</option><option value="precommit-failure">Injected pre-commit rejection (test fixture only)</option></select></label>
 <small>Overlap establishes dispatch overlap, not simultaneous database transactions. Adapter-injected faults are not native failures.</small>
 {fault&&<label className="binding-check"><input type="checkbox" aria-label="Confirm disposable fault adapter" checked={confirmFaultAdapter} onChange={e=>setConfirmFaultAdapter(e.target.checked)}/> I confirm this disposable target supports the selected injected fault adapter: {fault}. No live application.</label>}
 <label>HTTP timeout (ms)<input type="number" min={100} max={10000} value={httpTimeout} onChange={e=>setHttpTimeout(Number(e.target.value))}/></label>
 {!validHttp&&<p className="workspace-empty">A loopback URL with explicit port, authorized POST endpoint, valid correlation and outcome fields and a JSON object are required. No credentials, paths on the base URL, or non-loopback hosts.</p>}
 </div>}
 </details>
 <label>Execution isolation<select aria-label="Execution isolation" value={isolationMode} onChange={e=>setIsolationMode(e.target.value as typeof isolationMode)}><option value="trusted-local">Trusted local (not a security sandbox)</option><option value="container-required">Require network-disabled container</option></select></label>
 {isolationMode==='trusted-local'?<p className="workspace-empty">Trusted-local is for code you already trust and disposable fixtures only. It limits process execution but cannot guarantee filesystem/network confinement.</p>:<div className="workspace-form"><label>Approved container image digest<input value={containerImage} onChange={e=>setContainerImage(e.target.value)} placeholder="sha256:…"/></label><label>Approved absolute source directory<input value={containerSourceDir} onChange={e=>setContainerSourceDir(e.target.value)} placeholder="/path/to/disposable/source"/></label><p className="workspace-empty">Requires a compatible runner and actual approved container image. No network and no silent fallback. Direct external loopback HTTP observation is incompatible with this network-disabled mode.</p></div>}
 <label>Runtime budget (ms)<input type="number" min={1000} max={900000} value={budget} onChange={e=>setBudget(Number(e.target.value))}/></label>
 <p className="workspace-empty">Local runner, process-exit readiness and disposable cleanup are the configured experiment protocol. No live payment, email, or user data is authorized by these fields.</p>
 <button type="button" className="secondary-button" disabled={!canAuthorize||!valid||!state.interaction||!state.obligation||busy} onClick={()=>{setReviewed(serialized);setConsent(false);setNotice('')}}>Review authorized experiment</button>
 {!valid&&<p className="workspace-empty">Enter a real script hash, argv, relative SQLite path, table/columns, and authorized endpoints. Review requires a valid configuration.</p>}
 {valid&&(!state.interaction||!state.obligation)&&<p className="workspace-empty">Confirm a current interaction mapping and approve a current obligation before authorizing execution.</p>}
 {reviewedCurrent&&<div className="binding-review">
 <h4>Review exact scope before approval</h4><pre>{JSON.stringify({...payload,collectorConfig:collector,consent:true},null,2)}</pre>
 <label className="binding-check"><input type="checkbox" aria-label="Authorize reviewed isolated experiment" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I authorize only this script, snapshot, collector and selected test endpoints for the execution mode above.</label>
 <button type="button" className="run-button" disabled={!canAuthorize||!consent||busy} onClick={()=>void approve()}>{busy?'Submitting…':'Approve reviewed binding'}</button></div>}
 {reviewed&&!reviewedCurrent&&<p role="status">Configuration changed. Review it again; previous consent cannot authorize the changed scope.</p>}
 {notice&&<p role="status" className="workspace-notice">{notice}</p>}
 {approvedBinding&&<p className="workspace-empty">A binding approval is recorded for this snapshot and restored from the server after refresh. Its earlier collector metadata does not establish independent readback. Verify through a controlled investigation.</p>}
 </div>
 </>}
 </div>
}
