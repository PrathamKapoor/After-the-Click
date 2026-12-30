#!/usr/bin/env node
// Runs only the ten fixed, owner-authorized synthetic programs below. No score key is opened.
// Authoritative effect counts come from separate, read-only storage readers, never from stdout.
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,cpSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const home=fileURLToPath(new URL('../',import.meta.url)),fixture=join(home,'fixtures/qualification60');
const [dest,part]=process.argv.slice(2);
if(!dest||!['primary','holdout'].includes(part)||existsSync(dest))throw Error('Usage: node scripts/evaluate-qualification60.mjs NEW_DIR primary|holdout');
const out=resolve(dest),now=()=>process.hrtime.bigint().toString(),sha=x=>createHash('sha256').update(x).digest('hex');
const planBytes=readFileSync(join(fixture,'plan.json')),seal=JSON.parse(readFileSync(join(fixture,'seal.json')));
if(sha(planBytes)!==seal.digests['plan.json'])throw Error('Unsealed case protocol');
const plan=JSON.parse(planBytes).filter(c=>c.partition===part).sort((a,b)=>a.seed-b.seed);
const apps=['checkout','outbox','journal','seatmap','cache','webhook','inventory','worker','document','eventlog'];
const sourceFor=(app,v)=>{if(!apps.includes(app)||!['v1','v2','v3'].includes(v))throw Error('Unapproved target');return readFileSync(join(fixture,'targets',app+'.py'),'utf8').replace('MUTATION = False','MUTATION = '+(v==='v2'?'True':'False'))+'\n# fixture revision '+v+'\n'};
const code=x=>{const r=spawnSync('python3',x,{encoding:'utf8',timeout:6000,env:{PATH:process.env.PATH,PYTHONDONTWRITEBYTECODE:'1'},maxBuffer:64000});if(r.error||r.signal)throw Error(String(r.error||r.signal));return r};
const meter=(path,args)=>{const r=code([path,...args]);if(r.status!==0)throw Error('reader failed '+r.stderr);return JSON.parse(r.stdout)};
const collector=join(fixture,'collect.py'),collectorHash=sha(readFileSync(collector));
mkdirSync(out,{recursive:true});
let errors=0;
for(const c of plan){
 const began=performance.now(),stage=mkdtempSync(join(tmpdir(),'atc60-case-')),od=join(out,c.id);mkdirSync(od);
 try{
  const pr='fixture-'+c.app,operation='submit',key='req-'+c.seed,owner='tenant-A',coord={scenario:'retry',repetition:1};
  const reviewed={requiredCases:[coord],retryWindowMs:10000,obligations:[{id:'one-consequence',semanticVersion:'1.0.0',effect:'confirmation',unit:'record',text:'Repeating this request causes at most one durable '+c.app+' consequence.',predicate:{kind:'lte',value:1}}]};
  const configDigest=sha(JSON.stringify({reviewed,collectorHash,owner})),envelope={schemaVersion:2,operation:'reviewed-comparison',comparison:{schemaVersion:1,project:pr,action:operation,policy:'retry'},reviewed,readbacks:[]};
  const phys={},witnesses={};
  for(const side of ['baseline','candidate']){
   const dir=join(stage,side);mkdirSync(dir);const state=join(dir,'db');mkdirSync(state);
   const path=join(dir,'run.py'),source=sourceFor(c.app,side==='baseline'?'v1':c.revision);writeFileSync(path,source);
   const digest=sha(source),payloadDigest=sha(JSON.stringify([owner,key]));
   const run=(o,k,lost)=>{const r=code([path,state,o,k,lost?'lost':'reply']);if(r.status!==(lost?75:0))throw Error('fixture failed '+r.status+' '+r.stderr);return {exit:r.status,visible:r.stdout.trim()};};
   const read=(stateLoc,o,k)=>meter(collector,[stateLoc,c.app,o,k]);
   if(['owner','owner-and-key','lookalike'].includes(c.noise))run(c.noise==='lookalike'?'tenant-Α':'tenant-B',key,false);
   if(['key','owner-and-key'].includes(c.noise))run(owner,key+'-old',false);
   const firstNs=now(),first=run(owner,key,true);
   const lagged=join(dir,'projection');if(c.readback==='dual'&&side==='candidate')cpSync(state,lagged,{recursive:true});
   // Every delivery uses a fresh process. In reopen cases explicitly move/restore a closed store to a fresh directory.
   if(c.reopen){const rec=join(dir,'persisted');cpSync(state,rec,{recursive:true});rmSync(state,{recursive:true});cpSync(rec,state,{recursive:true});}
   const retryNs=now(),retry=run(owner,key,false),completedNs=now();
   const access=side==='baseline'?'full':c.readback;
   let reads=null,primary=null,projection=null;
   if(access!=='withheld'){
    primary=read(state,owner,key);if(access==='dual')projection=read(lagged,owner,key);
    if(access!=='dual'||JSON.stringify(primary)===JSON.stringify(projection))reads=[{effect:'confirmation',count:primary.length,records:primary.map(id=>'record-'+sha(JSON.stringify([c.app,id]))),complete:true,observedNs:now()}];
   }
   const cutoffNs=now(),bindings={...coord,logicalRequest:key,cutoffNs,payloadDigest,attempts:2};
   const revision=digest;
   envelope.comparison[side]={revision,sourceDigest:digest,configDigest,adapter:'local-fixture-physical-reader-v1',cases:[bindings]};
   if(reads)envelope.readbacks.push({project:pr,action:operation,revision,sourceDigest:digest,configDigest,...coord,logicalRequest:key,cutoffNs,completedNs,terminalAttempts:[1,2],intent:{owner,retryOwner:owner,requestKey:key,retryKey:key,payloadDigest,retryPayloadDigest:payloadDigest,firstNs,retryNs},reads});
   witnesses[side]={sourceSha256:digest,access,primary,projection,first,retry,firstNs,retryNs,completedNs,cutoffNs,excludedNoise:c.noise};
   // Quarantined post-run state copy; scorer-only oracle sees this, not the evaluator.
   const auditState=join(od,'physical-'+side);cpSync(state,auditState,{recursive:true});phys[side]=auditState;
  }
  const ep=join(od,'input.json');writeFileSync(ep,JSON.stringify(envelope));
  const cli=spawnSync(process.execPath,[join(home,'scripts/atc-cli.ts'),'compare',ep,'--trusted-readback','--output',join(od,'receipt.json')],{encoding:'utf8',timeout:20000,maxBuffer:8*1024*1024});
  if(![0,10,11].includes(cli.status))throw Error('CLI '+cli.status+': '+cli.stderr);
  const receipt=JSON.parse(readFileSync(join(od,'receipt.json'))),result=receipt.payload.evaluation.result;
  const status=result.candidate?.status,verdict=({'Supported in tested cases':'supported',Refuted:'contradicted',Unresolved:'unresolved'})[status];
  if(!verdict)throw Error('Unknown status '+String(status));
  for(const side of ['baseline','candidate'])phys[side]=meter(collector,[phys[side],c.app,owner,key]);
  writeFileSync(join(od,'observed.json'),JSON.stringify({case:c,verdict,exit:cli.status,receiptDigest:receipt.digest,witnesses,scorerOnlyPhysical:phys,elapsedMs:performance.now()-began}));
 }catch(e){errors++;writeFileSync(join(od,'error.txt'),String(e.stack??e));console.error(c.id,String(e));}
 finally{rmSync(stage,{recursive:true,force:true});}
}
writeFileSync(join(out,'run.json'),JSON.stringify({version:1,planDigest:sha(planBytes),partition:part,platform:process.platform,node:process.version,scenarios:plan.length,errors,endedAt:new Date().toISOString()},null,2));
console.log(JSON.stringify({partition:part,scenarios:plan.length,errors}));if(errors)process.exitCode=1;
