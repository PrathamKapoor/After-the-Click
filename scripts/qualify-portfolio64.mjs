#!/usr/bin/env node
// Runs the established independent application/fixture portfolio. Cooked has a separate owned harness.
// No fetch, no package installs, no external account, no mutation of input checkouts.
import {resolve,join} from 'node:path';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const home=fileURLToPath(new URL('../',import.meta.url));
const [output,study]=process.argv.slice(2);
if(!output||existsSync(output))throw Error('Usage: node scripts/qualify-portfolio64.mjs NEW_DIRECTORY [STUDYPILOT_CHECKOUT]');
const out=resolve(output);mkdirSync(out,{recursive:true});const steps=[],checks=[];
const json=f=>JSON.parse(readFileSync(join(out,f),'utf8'));
function run(id,args,stdoutFile=id+'.stdout'){
 const begin=new Date().toISOString(),clock=performance.now(),p=spawnSync(process.execPath,args,{cwd:home,encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024});
 writeFileSync(join(out,stdoutFile),p.stdout??'');writeFileSync(join(out,id+'.stderr'),p.stderr??'');
 steps.push({id,command:['node',...args.map(s=>s.replaceAll(out,'OUTPUT').replaceAll(study?resolve(study):'__absent__','STUDYPILOT'))],begin,end:new Date().toISOString(),elapsedMs:performance.now()-clock,exit:p.status,signal:p.signal,error:p.error?.message??null});
 return p.status===0&&!p.error;
}
const add=(app,n,matches,details)=>checks.push({app,cases:n,matched:matches,details});const supported=['supported','contradicted','unresolved'];
for(const workflow of ['practice','memory-save']){
 if(!study){add('StudyPilot '+workflow,3,0,'Blocked: provide pinned e72cb0df0724f1108d12ae4c3a289600a9422fa6 checkout');continue;}
 const id='studypilot-'+workflow,name=id+'.json';if(run(id,['scripts/validate-studypilot-platform.mjs',resolve(study),join(out,name),workflow])){
  const d=json(name),vals=d.results.map(r=>r.status==='complete'?r.verdict:null);add('StudyPilot '+workflow,3,vals.filter((v,i)=>v===supported[i]).length,{revision:d.sourceRevision,observed:vals});
 }else add('StudyPilot '+workflow,3,0,'Command failed; inspect stderr');
}
if(run('commerce-conventional',['scripts/validate-external-baselines.mjs',join(out,'conventional.json')])&&run('commerce-platform',['scripts/validate-external-platform.mjs',join(out,'platform.json')])&&run('commerce-score',['scripts/score-external-validation.mjs',join(out,'conventional.json'),join(out,'platform.json'),'fixtures/external-validation/expected.json'],'commerce.json')){
 const d=json('commerce.json');add('Sealed synthetic checkout',8,d.platform.exactMatches,{physical:d.platform.physicalRegressions,detected:d.platform.physicalRegressionsDetected,abstained:d.platform.correctAbstentions,expected:d.platform.expectedAbstentions});
}else add('Sealed synthetic checkout',8,0,'Command failed; inspect stderr');
if(run('express',['scripts/verify-onboard-express.mjs'],'express.json')){const vals=json('express.json').results.map(c=>c.verdict);add('Express reservation fixture',3,vals.filter((v,i)=>v===supported[i]).length,vals);}else add('Express reservation fixture',3,0,'Command failed; inspect stderr');
if(run('async',['scripts/validate-async-documents.mjs',join(out,'async.json')])){const vals=json('async.json').results.map(c=>c.status==='complete'?c.verdict:null),exp=['supported','contradicted','supported','unresolved','unresolved'];add('Independently authored async document fixture',5,vals.filter((v,i)=>v===exp[i]).length,vals);}else add('Independently authored async document fixture',5,0,'Command failed; inspect stderr');
const report={schema:1,revision:spawnSync('git',['-C',home,'rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim(),scope:'22 previously established portfolio cases; separate from 100 new authored cases and from Cooked. StudyPilot is one real project with two workflows, not two independent applications.',checks,steps};
writeFileSync(join(out,'portfolio.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(checks));if(checks.some(row=>row.cases!==row.matched))process.exitCode=1;
