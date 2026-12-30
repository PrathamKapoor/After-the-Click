#!/usr/bin/env node
// Portable, Node-only command facade. It never treats configuration discovery
// or a locally generated review receipt as authorization to launch a target.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,statSync,realpathSync} from 'node:fs';
import {resolve,dirname,isAbsolute,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const args=process.argv.slice(2), command=args.shift();
const help=`After the Click — local developer CLI (Node 24)
Usage: node scripts/atc.mjs COMMAND [arguments]
  init CONFIG.json                            Create an inert versioned project draft
  discover SOURCE_DIR FILE [...]              Static onboarding proposal (no execution)
  review CONFIG.json [--approve-digest SHA --out RECEIPT.json]
                                              Validate and explicitly review exact config
  doctor                                      Inspect local prerequisites (no credentials)
  impact REPO BASE HEAD OBLIGATIONS.json [OUT]  Read-only immutable Git impact report
  investigate CONFIG.json REVIEW.json --trusted-local
                                              Run approved local Git gate
  gate --repo ... --base ... --head ... --policy ... --out ...
                                              Existing direct trusted release gate
  validate INPUT | compare INPUT ...           Existing version-2 portable evaluator
  verify RECEIPT ... | replay RECEIPT ...       Offline anchor/recomputation check
  report GATE_DIRECTORY                        Read saved human/JSON gate result
Exit: 0 success, 2 invalid input/prerequisite, 3 receipt mismatch,
4 infrastructure failure, 10 contradiction, 11 unresolved.
Discovery and impact reports are not observations or release acceptance.`;
const sha=b=>createHash('sha256').update(b).digest('hex');
const emit=x=>console.log(JSON.stringify(x,null,2));
function requireThat(ok,message){if(!ok)throw Error(message);}
function readJSON(path, max=1024*1024){requireThat(typeof path==='string'&&!path.startsWith('-'),'Expected file path');const st=statSync(path);requireThat(st.isFile()&&st.size<=max,'Expected bounded JSON file');return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));}
function writeNew(path,x){requireThat(typeof path==='string'&&!path.startsWith('-'),'Expected output path');writeFileSync(path,JSON.stringify(x,null,2)+'\n',{flag:'wx'});}
function run(script,parameters){
  const p=resolve(root,'scripts',script);
  requireThat(existsSync(p),'Command not installed: '+script);
  const r=spawnSync(process.execPath,[p,...parameters],{stdio:'inherit',env:process.env,timeout:900000});
  if(r.error)throw r.error;process.exitCode=r.status??4;
}
const legacy=()=>existsSync(resolve(root,'scripts/atc-cli.js'))?'atc-cli.js':'atc-cli.ts';
const draft={schemaVersion:1,scope:'trusted-local-only',reviewState:'draft',sourceRevision:'',candidateRevision:'',repository:'.',trustedPolicyRoot:'',policy:'',output:'atc-evidence',runtime:{node:'24',isolation:'trusted-local'},reviewed:{interactions:[],obligations:[],authorizedEndpoints:[],collectorMappings:[],experimentCapabilities:[],failureBudget:{maxCases:10},evidencePolicy:'independent-scoped-readback',releasePolicy:'fail-unresolved',report:'json+markdown'}};
function config(path){
  const bytes=readFileSync(path);requireThat(bytes.length<=1024*1024,'Configuration too large');
  const value=JSON.parse(bytes);
  requireThat(value&&value.schemaVersion===1,'Unsupported project config version; run init and explicitly migrate');
  requireThat(value.scope==='trusted-local-only'&&value.runtime?.isolation==='trusted-local','This facade supports trusted-local only. Required isolation must not downgrade.');
  requireThat(typeof value.repository==='string'&&typeof value.trustedPolicyRoot==='string'&&typeof value.policy==='string'&&typeof value.output==='string','Missing config fields');
  requireThat(value.reviewed&&Array.isArray(value.reviewed.obligations)&&Array.isArray(value.reviewed.collectorMappings)&&Array.isArray(value.reviewed.interactions)&&Array.isArray(value.reviewed.authorizedEndpoints)&&Array.isArray(value.reviewed.experimentCapabilities),'Missing reviewed configuration sections');
  const missing=['sourceRevision','candidateRevision','trustedPolicyRoot','policy'].filter(k=>typeof value[k]!=='string'||!value[k].trim());
  if(!missing.includes('sourceRevision'))requireThat(/^[a-f0-9]{40,64}$/.test(value.sourceRevision),'Baseline must be an immutable full Git commit SHA');
  if(!missing.includes('candidateRevision'))requireThat(/^[a-f0-9]{40,64}$/.test(value.candidateRevision),'Candidate must be an immutable full Git commit SHA');
  return {value,digest:sha(bytes),missing};
}
function probe(program,argv){
  const r=spawnSync(program,argv,{encoding:'utf8',timeout:4000,maxBuffer:8192,windowsHide:true});
  return {available:r.status===0,exit:r.status??null,version:r.status===0?String(r.stdout||r.stderr).split(/\r?\n/)[0].slice(0,160):null};
}
const contained=(base,p)=>{const rel=relative(base,p);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));};
try{
  if(!command||['help','--help','-h'].includes(command)){console.log(help);}
  else if(command==='init'){
    requireThat(args.length===1,'init needs a new JSON path');writeNew(args[0],draft);emit({status:'draft-created',executionAuthorized:false,missing:['sourceRevision','candidateRevision','trustedPolicyRoot','policy']});
  }else if(command==='discover'){requireThat(args.length>=2,'discover requires explicit file selection');run('atc-onboard.mjs',args);}
  else if(command==='review'){
    requireThat(args.length===1||args.length===5&&args[1]==='--approve-digest'&&args[3]==='--out','review requires CONFIG [--approve-digest SHA --out FILE]');
    const x=config(args[0]);
    if(args.length===1)emit({schemaVersion:1,configDigest:x.digest,missing:x.missing,status:x.missing.length?'draft':'review-ready',executionAuthorized:false});
    else {requireThat(x.missing.length===0&&x.digest===args[2],'Incomplete config or digest mismatch');const c=x.value,base=dirname(resolve(args[0])),policyRoot=realpathSync(resolve(base,c.trustedPolicyRoot)),policyPath=realpathSync(resolve(policyRoot,c.policy));requireThat(contained(policyRoot,policyPath),'Policy escapes explicitly trusted root');const policyBytes=readFileSync(policyPath);requireThat(policyBytes.length<=65536,'Policy too large');const policy=JSON.parse(policyBytes);requireThat(typeof policy.collectorPath==='string','Missing reviewed independent collector');const collector=realpathSync(resolve(policyRoot,policy.collectorPath));requireThat(contained(policyRoot,collector),'Collector escapes explicitly trusted root');const r={schemaVersion:1,configDigest:x.digest,policyDigest:sha(policyBytes),collectorDigest:sha(readFileSync(collector)),status:'reviewed-local',scope:'exact config and policy bytes only; explicit --trusted-local required'};writeNew(args[4],r);emit(r);}
  }else if(command==='doctor'){
    requireThat(args.length===0,'doctor accepts no paths');const checks={node:{available:process.versions.node.startsWith('24.'),version:process.version},git:probe('git',['--version']),python:probe(process.platform==='win32'?'python':'python3',['--version']),postgresClient:probe('psql',['--version']),docker:probe('docker',['--version']),podman:probe('podman',['--version'])};
    let sqlite=false;try{const {DatabaseSync}=await import('node:sqlite');const d=new DatabaseSync(':memory:');sqlite=d.prepare('select 1 as ok').get().ok===1;d.close();}catch{}
    const required=['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','BETTER_AUTH_SECRET'];const configured=Object.fromEntries(required.map(k=>[k,!!process.env[k]?.trim()]));
    const databaseSource=process.env.DATABASE_URL?.trim()?'DATABASE_URL':process.env.POSTGRES_URL?.trim()?'POSTGRES_URL':'none';
    emit({schemaVersion:1,platform:process.platform,arch:process.arch,checks,sqlite,databaseSource,authEnvironmentPresence:configured,authMissing:[...required.filter(k=>!configured[k]),...(databaseSource==='none'?['DATABASE_URL or POSTGRES_URL']:[])],execution:{trustedLocal:checks.node.available&&checks.git.available,isolated:'not-qualified; tool availability is not runtime acceptance',hosted:'not-verified'},credentialValuesExposed:false});
    if(!checks.node.available||!checks.git.available||!sqlite)process.exitCode=2;
  }else if(command==='impact'){run('atc-impact.mjs',args);}
  else if(command==='investigate'){
    requireThat(args.length===3&&args[2]==='--trusted-local','investigate requires CONFIG REVIEW --trusted-local (disposable authorized targets only)');
    const x=config(args[0]),r=readJSON(args[1]),c=x.value;
    requireThat(!x.missing.length&&r.schemaVersion===1&&r.configDigest===x.digest&&r.status==='reviewed-local','Exact reviewed config required');
    const base=dirname(resolve(args[0])),policyRoot=realpathSync(resolve(base,c.trustedPolicyRoot)),policyPath=realpathSync(resolve(policyRoot,c.policy));
    requireThat(contained(policyRoot,policyPath),'Policy escapes explicitly trusted root');
    const bytes=readFileSync(policyPath);requireThat(bytes.length<=65536&&sha(bytes)===r.policyDigest,'Policy changed since review');
    const p=JSON.parse(bytes),collector=realpathSync(resolve(policyRoot,p.collectorPath));
    requireThat(contained(policyRoot,collector)&&sha(readFileSync(collector))===r.collectorDigest,'Collector changed since review');
    run('atc-release-gate.mjs',['--repo',resolve(base,c.repository),'--base',c.sourceRevision,'--head',c.candidateRevision,'--trusted-policy-root',policyRoot,'--policy',policyPath,'--out',resolve(base,c.output)]);
  }else if(command==='gate'){run('atc-release-gate.mjs',args);}
  else if(['validate','compare','verify','replay'].includes(command)){run(legacy(),[command==='replay'?'verify':command,...args]);}
  else if(command==='report'){
    requireThat(args.length===1,'report requires a gate evidence directory');const report=readJSON(resolve(args[0],'gate-result.json'));emit({status:'saved-report',verifiedLive:false,report,summary:readFileSync(resolve(args[0],'summary.md'),'utf8').slice(0,65536)});
  }else throw Error(help);
}catch(e){console.error(JSON.stringify({code:'INVALID_OR_UNAVAILABLE',error:String(e.message)}));process.exitCode=2;}
