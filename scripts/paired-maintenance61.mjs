#!/usr/bin/env node
// Actual immutable fixture releases, balanced rotating order across three paired repetitions.
// Human authoring time is deliberately not estimated. Same running target revision and SQL access per arm.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir,cpus,release} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {runAsyncDocumentCase} from './validate-async-documents.mjs';
const out=process.argv[2];if(!out||existsSync(out))throw Error('Usage: node scripts/paired-maintenance61.mjs NEW_DIR');mkdirSync(out,{recursive:true});
const temp=mkdtempSync(join(tmpdir(),'atc61-git-')),root=resolve('fixtures/independent-async-documents'),sha=x=>createHash('sha256').update(x).digest('hex');
const git=(...a)=>execFileSync('git',['-C',temp,...a],{encoding:'utf8',timeout:6000}).trim();
const files=['server.mjs','worker.mjs','package.json'].map(path=>({path,content:readFileSync(join(root,path),'utf8')}));
const baseWording='Document received. Repeating the same request will not schedule another job.';
const touch=(files,fn)=>files.map(f=>({...f,content:fn(f.content,f.path)}));
const tasks=[];
const commit=(name,src)=>{for(const f of src)writeFileSync(join(temp,f.path),f.content);git('add','--',...src.map(f=>f.path));git('commit','--allow-empty','-qm','Synthetic benchmark: '+name);return git('rev-parse','HEAD');};
const read=rev=>git('ls-tree','--name-only',rev).split('\n').sort((a,b)=>a==='server.mjs'?-1:b==='server.mjs'?1:a.localeCompare(b)).map(path=>({path,content:execFileSync('git',['-C',temp,'show',rev+':'+path],{encoding:'utf8'})}));
try{
 git('init','-q');git('config','user.name','PrathamKapoor');git('config','user.email','77502608+PrathamKapoor@users.noreply.github.com');
 const base=commit('initial setup',files);tasks.push({id:'initial-setup',rev:base,base,changes:{}});
 const add=(id,ref,src,changes,expected='supported')=>{const rev=commit(id,src);tasks.push({id,rev,base:ref,changes,expected});return rev;};
 const schema=touch(files,s=>s.replaceAll('job_queue','work_items'));
 add('schema-rename',base,schema,{table:'work_items'});
 const route=touch(files,s=>s.replaceAll('/documents/submit','/documents/process'));
 add('route-move',base,route,{endpoint:'/documents/process'});
 const wording='Document accepted. Retrying does not schedule a second job.';
 add('wording-change',base,touch(files,s=>s.replaceAll(baseWording,wording)),{wording});
 // A real shared helper imported by both the HTTP app and its worker: a source mutation changes insertion policy.
 const withShared=touch(files,(s,path)=>path==='server.mjs'?"import {shouldSchedule} from './scheduling.mjs';\n"+s.replace("first||process.argv.includes('--seeded-duplicate')","shouldSchedule(first)"):path==='worker.mjs'?"import {workerDelay} from './scheduling.mjs';\n"+s.replace('setTimeout(', 'setTimeout('):s);
 const helper=safe=>"export const workerDelay = 20;\nexport const shouldSchedule = first => "+(safe?'first':'true')+";\n";
 const addHelper=(safe)=>[...withShared,{path:'scheduling.mjs',content:helper(safe)}];
 const ref=commit('establish shared scheduling policy',addHelper(true));
 const fault=add('shared-dependency',ref,addHelper(false),{},'contradicted');
 add('repair',fault,addHelper(true),{});
 git('bundle','create',resolve(out,'maintenance-revisions.bundle'),'--all');
 const arms=['conventional','reviewed','assisted'], rows=[];
 for(let rep=0;rep<3;rep++)for(const [i,t] of tasks.entries()){
  const src=read(t.rev),ref=read(t.base);
  for(let off=0;off<3;off++){
   const arm=arms[(off+i+rep)%3],start=performance.now(),cpu=process.cpuUsage();
   try{
    const result=await runAsyncDocumentCase({id:t.id,mode:'safe',readback:'full',changes:t.changes},arm,{files:src,referenceFiles:ref,paired:true,compareReference:t.id!=='initial-setup'});
    const verdict=result.verdict??result.baseline?.verdict;
    // Full raw, machine-readable evidence (local and synthetic). Timing rows are kept compact below.
    writeFileSync(join(out,[t.id,rep,arm].join('-')+'.json'),JSON.stringify(result));
    rows.push({task:t.id,rep:rep+1,arm,revision:t.rev,reference:t.base,expected:t.expected??'supported',verdict,wallMs:performance.now()-start,executionMs:result.executionMs??result.baseline.durationMs,processCpuUs:process.cpuUsage(cpu),changedTargetFiles:git('diff','--name-only',t.base,t.rev).split('\n').filter(Boolean),generatedConfigFiles:arm==='conventional'?1:2,approvedActions:result.approvalActions??0,suggestionsAccepted:result.assistedAccepted??[],manualSemanticFields:result.manualFields??[],scope:'automation execution; human effort unmeasured'});
   }catch(e){rows.push({task:t.id,rep:rep+1,arm,revision:t.rev,expected:t.expected??'supported',error:String(e.stack??e),wallMs:performance.now()-start});}
   writeFileSync(join(out,'paired.json'),JSON.stringify({schema:1,environment:{node:process.version,platform:process.platform,arch:process.arch,kernel:release(),cpu:cpus()[0]?.model},tasks,rows},null,2));
   console.log(t.id,rep+1,arm,rows.at(-1).verdict??rows.at(-1).error);
  }
 }
 if(rows.some(x=>x.error||x.expected!==x.verdict))process.exitCode=1;
}finally{rmSync(temp,{recursive:true,force:true});}
