import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { verifyCookedSource, verifyPreparedRoot, cookedSourcePaths } from './cooked-integrity.mjs';
import { verifyCookedInstallation } from './cooked-installation.mjs';
import { evaluateExternalComparison } from '../src/external-comparisons.ts';

export function proveNative503(before, failure, firstStatus, retryStatus, firstError) {
  if (firstStatus !== 503 || retryStatus !== 200 || !before.payloadDigest ||
      before.payloadDigest !== failure.payloadDigest || before.ticket !== 0 || failure.ticket !== 0 ||
      before.requestRecorded !== false || failure.requestRecorded !== false || !before.observedNs || !failure.observedNs || typeof firstError !== 'string' || !firstError) return undefined;
  return {firstStatus:503,retryStatus,firstError,beforeObservedNs:before.observedNs,failureObservedNs:failure.observedNs,beforePayloadDigest:before.payloadDigest,
    failurePayloadDigest:failure.payloadDigest,beforeTickets:before.ticket,failureTickets:failure.ticket,
    beforeReceipt:before.requestRecorded,failureReceipt:failure.requestRecorded};
}

function copyDependencies(source, destination) {
  if (process.platform !== 'win32' || !process.env.SystemRoot) {
    cpSync(source,destination,{recursive:true});
    return;
  }
  // Robocopy exit codes 0-7 report success; the complete copy is verified below.
  const result = spawnSync(join(process.env.SystemRoot,'System32','robocopy.exe'),
    [source,destination,'/E','/MT:16','/R:0','/W:0','/XJ','/NFL','/NDL','/NJH','/NJS','/NP'],
    {windowsHide:true,stdio:'ignore'});
  if (result.error || result.status === null || result.status >= 8)
    throw new Error('Cooked dependency copy failed');
}

export async function runCookedHarness(snapshotPath, { saveReport = false, onProgress, signal, mode = 'saved-response-lost' } = {}) {
if (!['saved-response-lost','native-503'].includes(mode)) throw new Error('Unsupported Cooked mode');
const progress = (phase, detail = {}) => { signal?.throwIfAborted(); onProgress?.({phase,...detail}); signal?.throwIfAborted(); };
progress('verify');
const snapshot = resolve(snapshotPath ?? '.local/cooked-clean');
if (process.version !== 'v24.21.0') throw new Error('Cooked requires Node v24.21.0');
verifyPreparedRoot(snapshot);
const inventoryDigest = verifyCookedSource(snapshot);
const dependencyDigest = verifyCookedInstallation(snapshot, inventoryDigest);
const pinned = '9d925610ab73951a222bf438f48e033576cc9b06082bee67d03ada29ac761dda';
const actual = createHash('sha256').update(readFileSync(join(snapshot,'src','lib','pickup-store.ts'))).digest('hex');
if (actual !== pinned) throw new Error('Cooked pickup-store source does not match the pinned revision.');
progress('preparation');
const root = mkdtempSync(join(tmpdir(),'atc-cooked-'));
const outputs = [];
const collected = new Map();
async function availablePort() {
  const probe = createServer();
  await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});
  const port = probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  return port;
}
try {
  for (const [index, mutant] of [false,true].entries()) {
    progress(mutant ? 'mutant' : 'authentic');
    const app = join(root,mutant?'mutant':'authentic');
    const data = join(root,mutant?'data-mutant':'data-authentic');
    mkdirSync(app);
    for (const path of cookedSourcePaths()) {
      const dest=join(app,path);
      mkdirSync(dirname(dest),{recursive:true});
      cpSync(join(snapshot,path),dest);
    }
    copyDependencies(join(snapshot,'node_modules'),join(app,'node_modules'));
    cpSync(join(snapshot,'.cooked-installation.json'),join(app,'.cooked-installation.json'));
    verifyPreparedRoot(app);
    if (verifyCookedSource(app)!==inventoryDigest || verifyCookedInstallation(app,inventoryDigest)!==dependencyDigest)
      throw new Error('Copied Cooked runtime differs from verified preparation');
    const storePath=join(app,'src','lib','pickup-store.ts');
    if(mutant) {
      const before=readFileSync(storePath,'utf8');
      const after=before.replace('if (!store.requests[key]) {','if (!store.requests[key] || action.kind === "book") {');
      if(after===before)throw new Error('Seeded mutation anchor missing.');
      writeFileSync(storePath,after);
    }
    const contentDigest=createHash('sha256').update(readFileSync(storePath)).digest('hex');
    const port=await availablePort();
    const allowed={};
    for (const key of ['SystemRoot','WINDIR','PATH','PATHEXT','TEMP','TMP','COMSPEC','USERPROFILE']) if(process.env[key])allowed[key]=process.env[key];
    const preload=resolve('scripts/cooked-clock.cjs').replaceAll('\\','/');
    signal?.throwIfAborted();
    const child=spawn(process.execPath,[join(app,'node_modules','next','dist','bin','next'),'dev',app,'-H','127.0.0.1','-p',String(port)],{cwd:app,env:{
      ...allowed,CAMPUS_PARTY_DIR:data,NODE_ENV:'development',NEXT_TELEMETRY_DISABLED:'1',NODE_OPTIONS:'--require "'+preload+'"'
    },stdio:['ignore','pipe','pipe'],windowsHide:true});
    const abort = () => child.kill();
    signal?.addEventListener('abort',abort,{once:true});
    let logs='';
    child.stdout.on('data',x=>logs+=x.toString());child.stderr.on('data',x=>logs+=x.toString());
    try {
      progress('boot',{pid:child.pid});
      const url='http://127.0.0.1:'+port+'/api/pickup';
      let bootstrap;
      for(let count=0;count<80;count++) {
        signal?.throwIfAborted();
        try { bootstrap=await fetch(url,{signal:AbortSignal.timeout(3000)}); if(bootstrap.status===200)break; } catch {}
        if(child.exitCode!==null) throw new Error('Cooked process exited: '+logs.slice(-1000));
        await delay(250);
      }
      if(!bootstrap||bootstrap.status!==200)throw new Error('Cooked bootstrap unavailable: '+logs.slice(0,2500)+'\n'+logs.slice(-1000));
      const cookie=bootstrap.headers.get('set-cookie')?.split(';')[0];
      if(!cookie)throw new Error('Cookie bootstrap missing');
      const rawDevice=cookie.slice(cookie.indexOf('=')+1);
      const owner=createHash('sha256').update(rawDevice).digest('hex');
      const database=join(data,'store.sqlite');
      const read=request=>{
        const db=new DatabaseSync(database,{readOnly:true});
        try {
          db.exec('BEGIN');
          const row=db.prepare('SELECT payload FROM state WHERE key=?').get('pickup:v1');
          if(!row)throw new Error('Pickup state missing');
          const state=JSON.parse(String(row.payload));
          const pass=state.passes[owner];
          const orders=state.orders.filter(x=>x.owner===owner&&x.passId===pass?.id);
          const held=orders.filter(x=>!['Collected','Cancelled','Expired'].includes(x.status)).length;
          const used=orders.filter(x=>x.status==='Collected').length;
          db.exec('COMMIT');
          const requestRecorded=request!==undefined && Object.hasOwn(state.requests,owner+':'+request);
          return {payloadDigest:createHash('sha256').update(String(row.payload)).digest('hex'),observedNs:(BigInt(Date.now())*1000000n).toString(),ticket:orders.length,held,used,available:pass&&pass.expires>1797401580000?15-held-used:0,
            requestRecorded,
            ticketIds:orders.map(x=>x.id),heldIds:orders.filter(x=>!['Collected','Cancelled','Expired'].includes(x.status)).map(x=>x.id),
            totals:orders.map(x=>x.total),statuses:orders.map(x=>x.status)};
        }finally{db.close()}
      };
      const post=async body=>{const response=await fetch(url,{method:'POST',headers:{cookie,'content-type':'application/json'},
        body:JSON.stringify(body),signal:AbortSignal.timeout(20_000)});return {status:response.status,body:await response.json()}};
      const activation=await post({request:randomUUID(),action:{kind:'activate',tier:'large'}});
      if(activation.status!==200)throw new Error('Pass activation failed');
      const line=(item,prep,option)=>({item,prep,option,count:1,note:''});
      const body={request:randomUUID(),action:{kind:'book',canteen:0,slot:1797406200000,name:'Synthetic',
        lines:[line('large','Jain',''),line('cold','Regular veg','Standard sugar'),line('sandwich','No onion or garlic','Standard butter')],
        benefit:'Pass',payment:'UPI'}};
      const before=read(body.request);
      const firstNs=(BigInt(Date.now())*1000000n).toString();
      let first, afterFirst;
      if (mode === 'native-503') {
        const lock = new DatabaseSync(database);
        try {
          lock.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
          first=await post(body);
          afterFirst=read(body.request);
        } finally { try { lock.exec('ROLLBACK'); } finally { lock.close(); } }
      } else {
        first=await post(body);
        afterFirst=read(body.request);
      }
      const retryNs=(BigInt(Date.now())*1000000n).toString();
      const retry=await post(body);
      const after=read(body.request);
      const completedNs=(BigInt(Date.now())*1000000n).toString();
      const native503=mode === 'native-503' ? proveNative503(before,afterFirst,first.status,retry.status,first.body?.error) : undefined;
      if (mode === 'native-503' && !native503) throw new Error('Native 503 prewrite boundary not proven');
      const expected=mode === 'native-503' ? 1 : mutant?2:1;
      const distinctIds = new Set(after.ticketIds);
      if(first.status!==(mode === 'native-503' ? 503 : 200) || retry.status!==200 || before.ticket!==0 || before.requestRecorded ||
        afterFirst.ticket!==(mode === 'native-503' ? 0 : 1) || afterFirst.requestRecorded!==(mode !== 'native-503') || !after.requestRecorded || after.ticket!==expected ||
        distinctIds.size!==expected || (mode !== 'native-503' && !distinctIds.has(afterFirst.ticketIds[0])) || after.held!==expected ||
        after.used!==0 || after.available!==15-expected) {
        throw new Error('Cooked HTTP status, request receipts or independent owner-scoped readback differ from the controlled case.');
      }
      const changedRequest=randomUUID();
      const changedKey=await post({...body,request:changedRequest});
      const separateRequest=read(changedRequest);
      if(changedKey.status!==200 || !separateRequest.requestRecorded || separateRequest.ticket!==expected+1)
        throw new Error('A new request identity was not treated separately.');
      const build=mutant?'seeded-mutant':'authentic-9016008';
      const payloadDigest=createHash('sha256').update(JSON.stringify(body.action)).digest('hex');
      const configDigest=createHash('sha256').update('cooked-local-pickup-v1').digest('hex');
      const logicalRequest='cooked-case-'+index;
      const {ticketIds,heldIds,...safeAfter}=after;
      const identifiers=ids=>Object.fromEntries(ids.map(id=>[id,{owner,requestKey:body.request,ticketId:id}]));
      const safe = value=>{const {ticketIds,heldIds,...other}=value;return other};
      collected.set(build,{project:'cooked',action:'pickup',revision:build,sourceDigest:contentDigest,configDigest,
        scenario:'saved',repetition:1,logicalRequest,cutoffNs:completedNs,completedNs,terminalAttempts:[1,2],
        conditions:mode === 'native-503' ? {'native-503-prewrite':'established'} : {'saved-response-lost':'established'},
        ...(native503 ? {native503} : {}),
        intent:{owner,retryOwner:owner,requestKey:body.request,retryKey:body.request,payloadDigest,retryPayloadDigest:payloadDigest,firstNs,retryNs},
        reads:[{effect:'ticket',count:after.ticket,observedNs:completedNs,complete:true,records:ticketIds,recordIdentifiers:identifiers(ticketIds)},
          {effect:'held',count:after.held,observedNs:completedNs,complete:true,records:heldIds,recordIdentifiers:identifiers(heldIds)}]});
      outputs.push({build,revision:'9016008fe72f8beda0ceb06d33056025e92b8fb4',
        sourceDigest:contentDigest,mode:'actual Next.js HTTP',transport:mode === 'native-503' ? 'SQLite writer contention; native HTTP response' : 'first HTTP 200 withheld after commit by local harness',
        scenario:mode,firstServerStatus:first.status,callerFirstStatus:mode === 'native-503' ? 503 : 504,callerFirstStatusOrigin:mode === 'native-503' ? 'native application' : 'injected by local harness',
        retryServerStatus:retry.status,before:safe(before),afterFirst:safe(afterFirst),after:safeAfter,
        changedKeyControl:{status:changedKey.status,tickets:separateRequest.ticket,scope:'separate request'},
        source:'Read-only SQLite snapshots of pickup:v1 with owner, pass and request receipt correlation in an isolated run',
        synthetic:true,condition:'same device, action, request ID, body and 60-second scope'});
    }finally{
      signal?.removeEventListener('abort',abort);
      child.kill();
      await Promise.race([new Promise(resolve=>child.once('exit',resolve)),delay(5000)]);
    }
  }
  const side=run=>{const read=collected.get(run.build);return {revision:run.build,sourceDigest:read.sourceDigest,configDigest:read.configDigest,adapter:'cooked-sqlite-v1',
    cases:[{scenario:'saved',repetition:1,logicalRequest:read.logicalRequest,cutoffNs:read.cutoffNs,payloadDigest:read.intent.payloadDigest,attempts:2}]};};
  const input={schemaVersion:1,project:'cooked',action:'pickup',policy:'local-synthetic',baseline:side(outputs[0]),candidate:side(outputs[1])};
  const report = {schemaVersion:1,integrity:{inventoryDigest,dependencyDigest,node:process.version,scope:'locally pinned source and locally inventoried installation; upstream provenance not authenticated'},
    scope:'internal local validation',runs:outputs};
  if (saveReport) {
    const text='If your pickup request times out, retry once on the same device with the same request ID. You’ll have exactly one pickup ticket and only one meal-pass credit on hold.';
    const clause=(effect,phrase,unit)=>({effect,unit,operator:'eq',value:1,text:phrase,start:text.indexOf(phrase),end:text.indexOf(phrase)+phrase.length});
    const claim={schemaVersion:1,id:'cooked-guidance',revision:1,text,audience:'student',trigger:'timeout',retryCount:1,retryWindowMs:60000,boundary:'terminal',confirmed:true,
      requiredCases:[{scenario:'saved',repetition:1}],clauses:[clause('ticket','exactly one pickup ticket','tickets'),clause('held','only one meal-pass credit on hold','credits')]};
    const collect=side=>collected.get(side.revision);
    const compare=evaluateExternalComparison({...input,claim},'engineer',collect);
    const reverse=evaluateExternalComparison({...input,claim,baseline:input.candidate,candidate:input.baseline},'engineer',collect);
    const traceOnly=evaluateExternalComparison({...input,claim},'engineer');
    if(compare.finding!=='Regression'||reverse.finding!=='Possible fix in tested cases'||traceOnly.candidate.status!=='Unresolved')
      throw new Error('Unexpected shared evaluator result');
    const verdict=side=>({revision:side.revision,status:side.status,clauses:side.clauses.map(({effect,text,status,tested,required,witnesses})=>({
      effect,text,status,tested,required,witnesses:witnesses.length}))});
    const historicalCounts=({requestRecorded,...counts})=>counts;
    report.runs=outputs.map(run=>({...run,before:historicalCounts(run.before),afterFirst:historicalCounts(run.afterFirst),
      after:historicalCounts(run.after),source:'read-only SQLite transaction on pickup:v1 payload'}));
    report.evaluation={finding:compare.finding,baseline:verdict(compare.baseline),candidate:verdict(compare.candidate),reverse:reverse.finding,
      withoutCollector:traceOnly.candidate.status};
    mkdirSync('docs/evidence/build04',{recursive:true});
    writeFileSync('docs/evidence/build04/cooked-control.json',JSON.stringify(report,null,2)+'\n');
  }
  progress('complete');
  return {report,input,readbacks:[...collected.entries()]};
}finally {rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:500})}
}

if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/cooked-harness.mjs')) {
  const result = await runCookedHarness(process.argv[2]);
  console.log(JSON.stringify(result.report,null,2));
}


