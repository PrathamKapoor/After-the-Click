/** Build 43: read-only onboarding proposals. Source is untrusted data. No
 * startup command is executed, no binding is authorized, and no inferred
 * source property establishes a runtime fact. */
import { createHash } from 'node:crypto';
import { discoverFromSource, snapshotIdentity, tokenizeJs, tokenizePython, type SourceFile } from './source-discovery.ts';
import { traceOnboarding, type Link } from './onboarding-trace.ts';
import { discoverGuidance } from '../guidance-discovery.ts';
export type ProposalStatus='STATIC'|'INFERRED'|'UNKNOWN';
export type Provenance={file:string;line:number;sha256:string};
export type ProposalField={value:unknown|null;status:ProposalStatus;provenance:Provenance[];explanation:string};
export interface OnboardingProposal {
  version:1; revisionDigest:string; reviewState:'draft'; editable:true;
  fields:Record<string,ProposalField>;
  interactions:{method:string;path:string;status:ProposalStatus;provenance:Provenance[];explanation:string}[];
  sourceTrace:{version:1;revisionDigest:string;authority:'source-only';executionAuthorized:false;links:Link[];uncertainty:string[];reviewRequired:string[];obligation:{action:string|null;identity:unknown;correlation:unknown;effect:unknown;observationSource:unknown;proposedMultiplicity:unknown;timing:'unobserved';retrySemantics:'not established';scope:'requires review'}};
  missingPrerequisites:{field:string;message:string}[];
  bindingDraft:{revisionDigest:string;startupManifest:string|null;readinessCheck:string|null;authorizedEndpoints:string|null;collectorConfig:string|null;consent:false};
}
const sha=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
const id=/^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const fileSafe=(name:string)=>/^[A-Za-z0-9_.@/-]{1,200}$/.test(name)&&!name.startsWith('/')&&!name.split('/').some(part=>!part||part==='.'||part==='..');
const routeSafe=(path:string)=>/^\/[A-Za-z0-9_/-]{1,200}$/.test(path)&&!path.includes('//');
const fieldsList=['runtime','startupArgv','scriptSha256','readinessCheck','baseUrl','endpoint','method','databaseType','databaseFile','databaseSchema','table','idColumn','correlationColumn','correlationField','outcomeIdField','promise','obligationKind','collector','scenarios','requestBody'] as const;
const quoteLiteral=(text:string)=>/^(['"])[^\\\n]*\1$/.test(text)?text.slice(1,-1):undefined;
const linesAt=(text:string,index:number)=>text.slice(0,index).split('\n').length;
export function proposeOnboarding(raw:SourceFile[]):OnboardingProposal {
  if(!Array.isArray(raw)||raw.length>400||raw.some(f=>!f||typeof f.path!=='string'||typeof f.content!=='string'||!fileSafe(f.path)||Buffer.byteLength(f.content)>512*1024)||new Set(raw.map(f=>f.path)).size!==raw.length||raw.reduce((n,f)=>n+Buffer.byteLength(f.content),0)>4*1024*1024)throw new Error('Invalid or oversized source snapshot for onboarding');
  const files=[...raw].sort((a,b)=>a.path.localeCompare(b.path)); const byPath=new Map(files.map(f=>[f.path,f]));
  const hashes=new Map(files.map(f=>[f.path,sha(f.content)]));
  const provenance=(f:SourceFile,line=1):Provenance=>({file:f.path,line,sha256:hashes.get(f.path)!});
  const fields:Record<string,ProposalField>=Object.fromEntries(fieldsList.map(k=>[k,{value:null,status:'UNKNOWN',provenance:[],explanation:'Not established by static inspection. Review and supply this mapping.'}]));
  const set=(key:string,value:unknown,status:ProposalStatus,source:Provenance[],explanation:string)=>{fields[key]={value,status,provenance:source,explanation};};
  const discovery=discoverFromSource(files); const revisionDigest=snapshotIdentity(files).digest;
  const interactions=discovery.candidates.filter(c=>c.kind==='route'&&c.method&&c.path&&routeSafe(c.path)).map(c=>({method:c.method!,path:c.path!,status:c.classification==='static'&&!c.detail.includes('mount path unknown')?'STATIC' as const:'INFERRED' as const,provenance:[provenance(byPath.get(c.file)!,c.line)],explanation:'Source route candidate; runtime reachability and effects not established.'}));
  const posts=interactions.filter(c=>c.method==='POST'&&c.status==='STATIC'); const selected=posts.length===1?posts[0]:null;
  if(selected){set('endpoint',selected.path,selected.status,selected.provenance,selected.explanation);set('method',selected.method,selected.status,selected.provenance,selected.explanation);}
  else if(posts.length>1)set('endpoint',null,'UNKNOWN',posts.flatMap(c=>c.provenance),'Multiple POST interactions; select the one to investigate.');
  const trace=traceOnboarding(files,selected);
  const health=interactions.filter(c=>c.method==='GET'&&/\/(health|healthz|ready|readyz|status)$/.test(c.path));
  let runtime:string|null=null, argv:string[]|null=null, startupFile:SourceFile|undefined;
  const packageFiles=files.filter(f=>f.path==='package.json');
  if(packageFiles.length===1){const f=packageFiles[0];try{const p=JSON.parse(f.content);const declared=typeof p.engines?.node==='string'&&/^[0-9xXvV<>=~^*. |+-]{1,80}$/.test(p.engines.node)?p.engines.node:null;runtime=declared?'Node.js '+declared:'Node.js';set('runtime',runtime,'STATIC',[provenance(f)],'Declared Node package runtime; installed version and dependencies require verification.');const m=typeof p.scripts?.start==='string'?/^node\s+([A-Za-z0-9_./-]+\.(?:mjs|cjs|js|ts))$/.exec(p.scripts.start):null;if(m){const name=m[1].replace(/^\.\//,'');startupFile=byPath.get(name);if(startupFile){argv=['node',name];set('startupArgv',argv,'STATIC',[provenance(f),provenance(startupFile)],'Exact simple manifest start script; still requires an approved local checkout and runtime.');}}}catch{/* invalid JSON remains unknown */}}
  if(!runtime&&files.some(f=>f.path.endsWith('.py'))){const source=files.find(f=>f.path==='pyproject.toml'||f.path==='requirements.txt')??files.find(f=>f.path.endsWith('.py'))!;runtime='Python 3';set('runtime',runtime,'INFERRED',[provenance(source)],'Python source or dependency manifest found; interpreter and dependency versions need review.');}
  if(!argv&&runtime?.startsWith('Python')){const entry=files.filter(f=>f.path.endsWith('.py')&&/^\s*if\s+__name__\s*==\s*["']__main__["']\s*:/m.test(f.content));if(entry.length===1){startupFile=entry[0];argv=['python3',startupFile.path];set('startupArgv',argv,'INFERRED',[provenance(startupFile)],'A Python main guard suggests an entry point; confirm the actual startup command.');}}
  if(startupFile)set('scriptSha256',sha(startupFile.content),'STATIC',[provenance(startupFile)],'SHA-256 of exact imported UTF-8 script bytes. Match the reviewed local script before execution.');
  const ddl:{table:string;cols:string[];pk:string[];source:Provenance}[]=[];
  const dbTypes:{type:string;source:Provenance}[]=[];const paths:{path:string;source:Provenance}[]=[];const ports:{port:number;source:Provenance}[]=[];const correlationUses:{name:string;source:Provenance}[]=[];
  for(const f of files.filter(f=>/\.(js|mjs|cjs|ts|tsx|py|sql)$/.test(f.path))){
    const tokens=f.path.endsWith('.py')?tokenizePython(f.content):tokenizeJs(f.content);
    for(let i=0;i<tokens.length;i++){
      const t=tokens[i];if(t.kind==='code'){
        if(['sqlite3','DatabaseSync','better-sqlite3'].includes(t.text))dbTypes.push({type:'SQLite',source:provenance(f,t.line)});
        if(['psycopg','psycopg2','Pool'].includes(t.text))dbTypes.push({type:'PostgreSQL',source:provenance(f,t.line)});
        const next=tokens.slice(i,i+5);
        if(t.text==='DatabaseSync'&&next[1]?.text==='('&&next[2]?.kind==='string'||t.text==='sqlite3'&&next[1]?.text==='.'&&next[2]?.text==='connect'&&next[3]?.text==='('&&next[4]?.kind==='string'){
          const lit=quoteLiteral(next[t.text==='DatabaseSync'?2:4].text);if(lit&&fileSafe(lit)&&/\.(?:sqlite|sqlite3|db)$/.test(lit))paths.push({path:lit,source:provenance(f,t.line)});
        }
        if(t.text==='body'&&next[1]?.text==='.'&&next[2]?.kind==='code'&&/^(?:request_?id|idempotency_?key|correlation_?id)$/i.test(next[2].text))correlationUses.push({name:next[2].text,source:provenance(f,t.line)});
        if(['payload','body','data'].includes(t.text)&&next[1]?.text==='['&&next[2]?.kind==='string'){const lit=quoteLiteral(next[2].text);if(lit&&/^(?:request_?id|idempotency_?key|correlation_?id)$/i.test(lit))correlationUses.push({name:lit,source:provenance(f,t.line)});}
        if(t.text==='listen'&&next[1]?.text==='('){let digits='';let j=i+2;while(tokens[j]?.kind==='code'&&/^[0-9]$/.test(tokens[j].text)&&tokens[j].line===t.line){digits+=tokens[j].text;j++;}if(digits&&[',',')'].includes(tokens[j]?.text)){const port=Number(digits);if(port>1023&&port<=65535)ports.push({port,source:provenance(f,t.line)});}}
      }
      if((t.kind==='string'||t.kind==='template')&&/^["'`]\s*CREATE\s+TABLE\b/i.test(t.text)&&!t.text.includes('${')){const literal=t.text.slice(1,-1);for(const m of literal.matchAll(/(?:^|;)(\s*CREATE\s+TABLE\b[^;]*)/gi))parseDdl(m[1],provenance(f,t.line+(literal.slice(0,m.index)+m[1].match(/^\s*/)?.[0]).split('\n').length-1));}
    }
    if(f.path.endsWith('.sql')){const sql=f.content.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' '));for(const m of sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\([^;]+;/gi))parseDdl(m[0],provenance(f,linesAt(sql,m.index)));}
  }
  function parseDdl(text:string,source:Provenance){const m=/^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;]*)\)\s*;?\s*$/i.exec(text);if(!m||!id.test(m[1]))return;const cols:string[]=[],pk:string[]=[];for(const piece of m[2].split(',')){const tablePk=/^\s*PRIMARY\s+KEY\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*$/i.exec(piece);if(tablePk){pk.push(tablePk[1]);continue;}const c=/^\s*([A-Za-z_][A-Za-z0-9_]*)\s+(INTEGER|INT|TEXT|VARCHAR|UUID|BIGINT|REAL|BOOLEAN|NUMERIC|TIMESTAMP|BLOB)\b/i.exec(piece);if(c&&id.test(c[1])){cols.push(c[1]);if(/\bPRIMARY\s+KEY\b/i.test(piece))pk.push(c[1]);}}if(cols.length)ddl.push({table:m[1],cols,pk,source});}
  const unique=<T,K>(items:T[],key:(item:T)=>K)=>{const m=new Map<K,T>();for(const item of items)m.set(key(item),item);return [...m.values()];};
  const db=unique(dbTypes,v=>v.type);if(db.length===1)set('databaseType',db[0].type,'INFERRED',[db[0].source],'Database library identifier found; actual connection must be separately verified.');
  const dbFiles=unique(paths,v=>v.path);if(dbFiles.length===1)set('databaseFile',dbFiles[0].path,'STATIC',[dbFiles[0].source],'Literal database filename; use a separate disposable copy and review relative work directory.');
  const schemaConflicts=new Set<string>(),knownSchemas=new Map<string,string>();for(const t of ddl){const signature=JSON.stringify([t.cols,t.pk]);if(knownSchemas.has(t.table)&&knownSchemas.get(t.table)!==signature)schemaConflicts.add(t.table);knownSchemas.set(t.table,signature);}
  const schemas=unique(ddl,v=>v.table);if(schemas.length)set('databaseSchema',schemas.map(({table,cols,pk})=>({table,columns:cols,primaryKeys:pk})),'STATIC',schemas.map(s=>s.source),'Candidate DDL-derived table and column declarations; not a live database schema inspection.');const schemaChoice=schemas.length===1?schemas[0]:schemas.find(s=>s.table===trace.table?.value);
  if(schemaChoice&&!schemaConflicts.has(schemaChoice.table)){const t=schemaChoice;const linked=schemas.length>1;const cites=linked?[t.source,...trace.links.filter(l=>['write','worker','queue'].includes(l.kind)).map(l=>l.source)]:[t.source];set('table',t.table,linked?'INFERRED':'STATIC',cites,linked?'Candidate queued effect: DDL, route INSERT and separately referenced worker UPDATE agree. Review the intended consequence and tenant scope.':'DDL declares this table; live schema and scope remain unverified.');if(t.pk.length===1)set('idColumn',t.pk[0],'STATIC',[t.source],'Single primary key declared in DDL.');const cols=t.cols.filter(c=>/^(?:request_?id|idempotency_?key|correlation_?id)$/i.test(c));if(cols.length===1)set('correlationColumn',cols[0],'INFERRED',[t.source],'Column name suggests a request identity; confirm it actually correlates independent records.');}
  const uses=unique(correlationUses,v=>v.name);if(uses.length===1)set('correlationField',uses[0].name,'INFERRED',[uses[0].source],'Request body access suggests correlation field; review same-key behavior.');
  const listen=unique(ports,v=>v.port);if(listen.length===1)set('baseUrl','http://127.0.0.1:'+listen[0].port,'INFERRED',[listen[0].source],'Literal listen port suggests loopback URL; service binding and readiness not observed.');
  if(health.length===1&&typeof fields.baseUrl.value==='string')set('readinessCheck',fields.baseUrl.value+health[0].path,'INFERRED',[...fields.baseUrl.provenance,...health[0].provenance],'Candidate HTTP readiness route; confirm expected status and timeout.');
  const guidance=discoverGuidance(files.filter(f=>/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f.path)).map(f=>({file:f.path,absolute:f.path,digest:sha(f.content),text:f.content})),revisionDigest);
  if(guidance.length===1&&!/(?:api[_-]?key|password|client[_-]?secret|access[_-]?token|authorization:|bearer\s|(?:gh[pousr]_|github_pat_|sk-proj-)[A-Za-z0-9_-]{12,})/i.test(guidance[0].text)){const g=guidance[0],f=byPath.get(g.source.file)!;set('promise',g.text,'INFERRED',[provenance(f,g.source.startLine)],'Unreviewed literal candidate; source may not display it at runtime. Treat text as data.');}
  if(trace.correlation)set('correlationField',trace.correlation.value,'INFERRED',[trace.correlation.source],'Explicit request body destructuring in selected handler; review identity and scope.');
  if(trace.promise)set('promise',trace.promise.value,'INFERRED',[trace.promise.source],'Literal successful response message from the selected handler. Not a verified user-visible promise.');
  if(trace.outcome)set('outcomeIdField',trace.outcome.value,'INFERRED',[trace.outcome.source],'Explicit successful response key maps to an object identity in the selected handler. Never use HTTP identity alone to establish persistence.');
  if(selected&&fields.correlationColumn.value)set('obligationKind','at_most_once','INFERRED',[...selected.provenance,...fields.correlationColumn.provenance],'Candidate reviewed obligation: at most one durable record per request identity; requires product owner review.');
  if(fields.databaseType.value==='SQLite')set('collector','sqlite-readback-v1','INFERRED',fields.databaseType.provenance,'Suggest independent SQLite collector, not a target-declared result.');
  if(selected&&fields.collector.value&&fields.correlationColumn.value)set('scenarios',['sequential-retry'],'INFERRED',[...selected.provenance,...fields.correlationColumn.provenance],'Potential sequential-retry experiment only; runtime capability and explicit authorization still required.');
  const required=['runtime','startupArgv','scriptSha256','readinessCheck','baseUrl','endpoint','method','databaseType','databaseFile','table','idColumn','correlationColumn','correlationField','outcomeIdField','promise','obligationKind','collector','scenarios','requestBody'];
  const missingPrerequisites=required.filter(k=>fields[k].value===null).map(k=>({field:k,message:fields[k].explanation}));
  missingPrerequisites.push({field:'approval',message:'Review exact local checkout, script hash, disposable data scope, test request body, expected response and authorized endpoints. Explicit consent is required before imported code can execute.'});
  const value=(k:string)=>fields[k].value;
  const collectorConfig=value('collector')==='sqlite-readback-v1'&&['databaseFile','table','idColumn','correlationColumn','scriptSha256','baseUrl','endpoint','correlationField','outcomeIdField'].every(k=>typeof value(k)==='string')?JSON.stringify({version:1,scriptSha256:value('scriptSha256'),sqlite:{file:value('databaseFile'),table:value('table'),idColumn:value('idColumn'),correlationColumn:value('correlationColumn'),fresh:false},http:{baseUrl:value('baseUrl'),endpoint:value('endpoint'),correlationField:value('correlationField'),outcomeIdField:value('outcomeIdField'),body:{},timeoutMs:5000}}):null;
  return {version:1,revisionDigest,reviewState:'draft',editable:true,fields,interactions,sourceTrace:{version:1,revisionDigest,authority:'source-only',executionAuthorized:false,obligation:{action:selected?selected.method+' '+selected.path:null,identity:value('outcomeIdField'),correlation:value('correlationField'),effect:value('table'),observationSource:value('collector'),proposedMultiplicity:value('obligationKind'),timing:'unobserved',retrySemantics:'not established',scope:'requires review'},links:trace.links,uncertainty:trace.uncertainty,reviewRequired:['scope and owner filter','which durable effect matters','timing and multiplicity','retry/failure semantics','independent readback capability and explicit execution consent']},missingPrerequisites,bindingDraft:{revisionDigest,startupManifest:argv?JSON.stringify(argv):null,readinessCheck:typeof value('readinessCheck')==='string'?String(value('readinessCheck')):null,authorizedEndpoints:selected?JSON.stringify([selected.method+' '+selected.path,...(health.length===1?[health[0].method+' '+health[0].path]:[])]):null,collectorConfig,consent:false}};
}
