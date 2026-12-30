import {useEffect,useState} from 'react';

type StepState={source:boolean;interaction:boolean;obligation:boolean;run:boolean};
type Props={projectId:string|null;revision:string|null;state:StepState;onApproved:()=>void};
type Binding={id:string;revision_digest:string;status:string;consent:number|boolean};
const ident=/^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const hash=/^[a-f0-9]{64}$/;
const relativePath=(s:string)=>!!s.trim()&&!/^[\\/]|^[A-Za-z]:/.test(s)&&!s.split(/[\\/]/).includes('..');
export default function ExecutionOnboarding({projectId,revision,state,onApproved}:Props){
 const [repository,setRepository]=useState('');
 const [argv,setArgv]=useState('');const [scriptSha,setScriptSha]=useState('');
 const [dbFile,setDbFile]=useState('');const [table,setTable]=useState('');
 const [idColumn,setIdColumn]=useState('id');const [correlationColumn,setCorrelationColumn]=useState('correlation_key');
 const [scopeColumn,setScopeColumn]=useState('');const [scopeValue,setScopeValue]=useState('');
 const [fresh,setFresh]=useState(true);const [endpoints,setEndpoints]=useState('');
 const [httpEnabled,setHttpEnabled]=useState(false);const [httpBase,setHttpBase]=useState('');const [httpEndpoint,setHttpEndpoint]=useState('');
 const [httpMode,setHttpMode]=useState<'field'|'header'>('field');const [httpCorrelation,setHttpCorrelation]=useState('request_id');
 const [httpHeader,setHttpHeader]=useState('idempotency-key');const [httpOutcome,setHttpOutcome]=useState('id');const [httpResponseCorrelation,setHttpResponseCorrelation]=useState('');
 const [httpBody,setHttpBody]=useState('{}');const [httpTimeout,setHttpTimeout]=useState(3000);
 const [budget,setBudget]=useState(90000);const [reviewed,setReviewed]=useState<string|null>(null);
 const [consent,setConsent]=useState(false);const [busy,setBusy]=useState(false);const [notice,setNotice]=useState('');
 const [bindings,setBindings]=useState<Binding[]>([]);
 useEffect(()=>{if(!projectId)return;let active=true;fetch('/api/workspace/projects/'+projectId+'/bindings',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>{if(active&&d)setBindings(d.bindings??[])}).catch(()=>null);return()=>{active=false}},[projectId,revision]);
 let startup:string[]=[];try{const a=JSON.parse(argv);if(Array.isArray(a)&&a.length>=2&&a.every(x=>typeof x==='string'&&x.length>0&&x.length<=512))startup=a}catch{}
 const allowedEndpoints=endpoints.split('\n').map(x=>x.trim()).filter(Boolean);
 const fieldPath=(x:string)=>!!x&&x.length<=256&&x.split('.').every(p=>/^[A-Za-z0-9_-]{1,64}$/.test(p)&&!['__proto__','constructor','prototype'].includes(p));
 let body:Record<string,unknown>|null=null;try{const parsed=JSON.parse(httpBody);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))body=parsed}catch{}
 let loopback=false;try{const url=new URL(httpBase);loopback=url.protocol==='http:'&&url.hostname==='127.0.0.1'&&!!url.port&&url.pathname==='/'&&!url.search&&!url.hash&&!url.username&&!url.password}catch{}
 const validHttp=!httpEnabled||(loopback&&/^\/[A-Za-z0-9_/-]{1,200}$/.test(httpEndpoint)&&!httpEndpoint.includes('//')&&allowedEndpoints.includes('POST '+httpEndpoint)&&
 (httpMode==='field'?fieldPath(httpCorrelation):['idempotency-key','x-correlation-id','x-request-id'].includes(httpHeader))&&fieldPath(httpOutcome)&&(!httpResponseCorrelation||fieldPath(httpResponseCorrelation))&&!!body&&Number.isInteger(httpTimeout)&&httpTimeout>=100&&httpTimeout<=10000);
 const validFields=!!revision&&hash.test(revision)&&startup.length>=2&&!/^(sh|bash|zsh|dash|ksh|fish|csh|tcsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)$/i.test(startup[0])&&hash.test(scriptSha)&&relativePath(dbFile)&&ident.test(table)&&ident.test(idColumn)&&ident.test(correlationColumn)&&
  (!scopeColumn?!scopeValue:ident.test(scopeColumn)&&scopeValue.length<=256)&&allowedEndpoints.length>0&&allowedEndpoints.every(s=>/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/[^\s]*$/.test(s))&&Number.isInteger(budget)&&budget>=1000&&budget<=900000;
 const collector={version:1,scriptSha256:scriptSha,sqlite:{file:dbFile,table,idColumn,correlationColumn,fresh,...(scopeColumn?{fixedScope:{column:scopeColumn,value:scopeValue}}:{})},...(httpEnabled?{http:{baseUrl:httpBase,endpoint:httpEndpoint,...(httpMode==='field'?{correlationField:httpCorrelation}:{correlationHeader:httpHeader}),outcomeIdField:httpOutcome,...(httpResponseCorrelation?{responseCorrelationField:httpResponseCorrelation}:{}),body,timeoutMs:httpTimeout}}:{})};
 const valid=validFields&&validHttp&&new TextEncoder().encode(JSON.stringify(collector)).length<=4096;
 const payload={revisionDigest:revision,repositoryRef:repository.trim(),runnerSelection:'local',startupManifest:JSON.stringify(startup),readinessCheck:'process-exit-after-evidence',authorizedEndpoints:JSON.stringify(allowedEndpoints),collectorConfig:JSON.stringify(collector),cleanupProcedure:'remove the disposable work directory',runtimeBudgetMs:budget};
 const serialized=JSON.stringify(payload);
 const reviewedCurrent=reviewed===serialized;
 const approvedBinding=bindings.some(x=>x.revision_digest===revision&&x.status==='approved'&&!!x.consent);
 async function approve(){
  if(!projectId||!valid||!state.interaction||!state.obligation||!reviewedCurrent||!consent||busy)return;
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
 const steps=[['Connect source','#connect-source',state.source],['Review interaction','#review-interaction',state.interaction],['Review promise','#review-promise',state.obligation],['Set independent collector','#binding-form',valid],['Review and authorize experiment','#binding-form',approvedBinding],['Run investigation','#run-investigation',state.run]] as const;
 return <div className="workspace-card workspace-card-wide onboarding-card" id="onboarding">
 <h3>Set up an investigation</h3><p className="workspace-empty">Six checkpoints. Source discovery and reviewed mappings are hypotheses; only the authorized independent collector can establish durable state.</p>
 <ol className="onboarding-steps">{steps.map(([label,href,complete],index)=><li key={label}><a href={href}><span>{index+1}. {label}</span><small>{complete?(index===3?'Configured':'Recorded'):(index===3?'Not configured':'Not recorded')}</small></a></li>)}</ol>
 {!projectId||!revision?<p className="workspace-empty">Select a project and connect its source to configure an experiment.</p>:<>
 <div id="binding-form" className="workspace-form"><h4>Configure authoritative readback</h4><p className="workspace-empty">Approval is scoped to the current source snapshot, exact script SHA-256, independent SQLite collector and authorized operations. Use only disposable test data. A configured collector does not prove it ran.</p>
 <label>Source snapshot digest<input value={revision} readOnly/></label>
 <label>Repository reference (optional)<input value={repository} onChange={e=>setRepository(e.target.value)} placeholder="local/test-app" maxLength={256}/></label>
 <label>Approved startup argv (JSON array)<textarea value={argv} onChange={e=>setArgv(e.target.value)} rows={2} placeholder={'["node","fixtures/approved-test.mjs"]'}/></label>
 <label>SHA-256 of actual experiment script<input value={scriptSha} onChange={e=>setScriptSha(e.target.value)} maxLength={64} placeholder="64 lower-case hex characters; compute from the actual file"/><small>Do not substitute a source snapshot hash. Example command: <code>sha256sum path/to/script.mjs</code></small></label>
 <label>SQLite file relative to disposable run directory<input value={dbFile} onChange={e=>setDbFile(e.target.value)} placeholder="probe.db" maxLength={512}/></label>
 <div className="binding-fields">
 <label>Table<input value={table} onChange={e=>setTable(e.target.value)} placeholder="bookings" maxLength={64}/></label>
 <label>Durable ID column<input value={idColumn} onChange={e=>setIdColumn(e.target.value)} maxLength={64}/></label>
 <label>Correlation column<input value={correlationColumn} onChange={e=>setCorrelationColumn(e.target.value)} maxLength={64}/></label>
 </div>
 <div className="binding-fields"><label>Optional fixed-scope column<input value={scopeColumn} onChange={e=>setScopeColumn(e.target.value)} placeholder="kind" maxLength={64}/></label><label>Scope value<input value={scopeValue} onChange={e=>setScopeValue(e.target.value)} maxLength={256}/></label></div>
 <label className="binding-check"><input type="checkbox" checked={fresh} onChange={e=>setFresh(e.target.checked)}/> A missing database before execution is expected in a fresh disposable run.</label>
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
 <label>HTTP timeout (ms)<input type="number" min={100} max={10000} value={httpTimeout} onChange={e=>setHttpTimeout(Number(e.target.value))}/></label>
 {!validHttp&&<p className="workspace-empty">A loopback URL with explicit port, authorized POST endpoint, valid correlation and outcome fields and a JSON object are required. No credentials, paths on the base URL, or non-loopback hosts.</p>}
 </div>}
 </details>
 <label>Runtime budget (ms)<input type="number" min={1000} max={900000} value={budget} onChange={e=>setBudget(Number(e.target.value))}/></label>
 <p className="workspace-empty">Local runner, process-exit readiness and disposable cleanup are the configured experiment protocol. No live payment, email, or user data is authorized by these fields.</p>
 <button type="button" className="secondary-button" disabled={!valid||!state.interaction||!state.obligation||busy} onClick={()=>{setReviewed(serialized);setConsent(false);setNotice('')}}>Review authorized experiment</button>
 {!valid&&<p className="workspace-empty">Enter a real script hash, argv, relative SQLite path, table/columns, and authorized endpoints. Review requires a valid configuration.</p>}
 {valid&&(!state.interaction||!state.obligation)&&<p className="workspace-empty">Confirm a current interaction mapping and approve a current obligation before authorizing execution.</p>}
 {reviewedCurrent&&<div className="binding-review">
 <h4>Review exact scope before approval</h4><pre>{JSON.stringify({...payload,collectorConfig:collector,consent:true},null,2)}</pre>
 <label className="binding-check"><input type="checkbox" aria-label="Authorize reviewed isolated experiment" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I authorize only this script, snapshot, collector and selected test endpoints in an isolated environment.</label>
 <button type="button" className="run-button" disabled={!consent||busy} onClick={()=>void approve()}>{busy?'Submitting…':'Approve reviewed binding'}</button></div>}
 {reviewed&&!reviewedCurrent&&<p role="status">Configuration changed. Review it again; previous consent cannot authorize the changed scope.</p>}
 {notice&&<p role="status" className="workspace-notice">{notice}</p>}
 {approvedBinding&&<p className="workspace-empty">A binding approval is recorded for this snapshot. Earlier binding metadata does not establish independent readback. Verify through a controlled investigation.</p>}
 </div>
 </>}
 </div>
}
