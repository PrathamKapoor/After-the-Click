// Public, predeclared integration controls; not a blind/production evaluation.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));if(process.argv.length!==3)throw Error('Usage: node scripts/verify-consumer-matrix.mjs NEW_OUTPUT_DIRECTORY');
const out=resolve(process.argv[2]);mkdirSync(out);
const repo=mkdtempSync(join(tmpdir(),'atc-matrix-'));
const git=(...a)=>execFileSync('git',['-C',repo,...a],{encoding:'utf8',timeout:15000});
const policyPath='examples/ci/consumer-matrix/policy.json',policy=JSON.parse(readFileSync(resolve(root,policyPath),'utf8'));
const correct=readFileSync(resolve(root,'examples/ci/consumer-matrix/target.mjs'),'utf8');
const reviewed={version:1,targetPath:policy.targetPath,prerequisites:policy.consumerContract.prerequisites,obligations:policy.reviewed.obligations};
const expectation={A:[0,'compatible','agreed'],B:[10,'compatible','agreed'],C:[0,'compatible','agreed'],D:[0,'compatible','agreed'],E:[11,'compatible','withheld'],F:[11,'compatible','conflicting-independent-projections'],G:[11,'incompatible',null],H:[11,'unsupported',null]};
try{
 git('init','-q');git('config','--local','user.name','PrathamKapoor');git('config','--local','user.email','77502608+PrathamKapoor@users.noreply.github.com');git('config','--local','user.useConfigOnly','true');
 const revisions={};
 const commit=(state,msg,source,declaration,doc)=>{
  writeFileSync(join(repo,'target.mjs'),source);writeFileSync(join(repo,'atc.json'),JSON.stringify(declaration,null,2)+'\n');writeFileSync(join(repo,'README.md'),doc+'\n');git('add','--','target.mjs','atc.json','README.md');git('commit','-qm','Synthetic consumer '+state+': '+msg);revisions[state]=git('rev-parse','HEAD').trim();
 };
 const doc='Local synthetic acceptance fixture; not production.';
 commit('A','correct',correct,reviewed,doc);
 commit('B','seeded duplicate downstream write',correct.replace("behavior='safe'","behavior='duplicate'"),reviewed,doc);
 commit('C','restore reviewed behavior',correct,reviewed,doc);
 commit('D','documentation-only change',correct,reviewed,doc+' Documentation changed.');
 commit('E','evidence withholding control',correct,reviewed,doc+' Withhold the candidate readback at the gate.');
 commit('F','two physical projections conflict',correct.replace("behavior='safe'","behavior='conflict'"),reviewed,doc);
 commit('G','changed reviewed wording',correct,{...reviewed,obligations:reviewed.obligations.map(o=>({...o,text:'A retry creates at most two confirmation jobs.',semanticVersion:'2.0.0',predicate:{kind:'lte',value:2}}))},doc);
 commit('H','unsupported execution prerequisite',correct,{...reviewed,prerequisites:['qualified-container']},doc);
 git('bundle','create',join(out,'synthetic-consumer.bundle'),'--all');
 const results=[];
 for(const [id,[expected,decision,witness]] of Object.entries(expectation)){
  const base=id==='C'?'B':id==='D'?'C':'A';
  const flags=['--repo',repo,'--base',revisions[base],'--head',revisions[id],'--policy',policyPath,'--out',join(out,id),...(id==='E'?['--withhold-candidate']:[])];
  const start=performance.now(),r=spawnSync(process.execPath,[join(root,'scripts/atc-consumer-gate.mjs'),...flags],{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:512*1024});
  writeFileSync(join(out,id+'.log'),r.stdout+r.stderr);assert.equal(r.status,expected,id+': '+r.stderr);
  const read=name=>JSON.parse(readFileSync(join(out,id,name),'utf8')),pre=read('preflight-result.json');assert.equal(pre.decision,decision);
  const result={id,base:revisions[base],candidate:revisions[id],exit:r.status,preflight:pre.decision,elapsedMs:Math.round(performance.now()-start),receiptDigest:null,readback:null,baseObserved:null,candidateObserved:null};
  if(witness){
   const gate=read('gate-result.json'),receipt=read('receipt.json');
   const obs=side=>gate.runs.find(o=>o.side===side).observed;
   assert.equal(obs('candidate').readback,witness);
   const count=o=>o.witnesses.map(w=>w.rows.length);
   result.baseObserved=count(obs('baseline'));result.candidateObserved=count(obs('candidate'));
   assert.deepEqual(result.baseObserved,id==='C'?[2,2]:[1,1]);
   assert.deepEqual(result.candidateObserved,id==='E'?[]:id==='F'?[1,2]:id==='B'?[2,2]:[1,1]);
   result.readback=witness;result.receiptDigest=receipt.digest;result.finding=receipt.payload.evaluation.result.finding;
   if(id==='D')assert.deepEqual(gate.impact.changedPaths,['README.md']);
  }else{assert.equal(pre.targetLaunches,0);assert.equal(existsSync(join(out,id,'receipt.json')),false);result.targetLaunches=0;}
  results.push(result);
 }
 writeFileSync(join(out,'matrix.json'),JSON.stringify({version:1,scope:'Independent reviewer-authored public development controls. Trusted-local synthetic target with two physical SQLite projections. No hosted run.',revisions,results},null,2)+'\n');
 console.log(JSON.stringify({passed:results.length,failed:0,outcomes:results.map(x=>[x.id,x.exit,x.preflight,x.readback])},null,2));
}finally{rmSync(repo,{recursive:true,force:true});}
