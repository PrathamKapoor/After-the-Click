// Reproducible local Git A/B/C demo. Only this disposable synthetic repository
// is edited. The independent commerce fixture's tracked source stays unchanged.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const out=resolve(process.argv[2]??'');if(!process.argv[2])throw Error('Usage: node scripts/demo-commerce-ci.mjs NEW_OUTPUT_DIRECTORY');
mkdirSync(out);
const repo=mkdtempSync(join(tmpdir(),'atc-commerce-review-'));
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:8*1024*1024});
const shas={};
try{
 git('init','-q');
 git('config','--local','user.name','PrathamKapoor');
 git('config','--local','user.email','77502608+PrathamKapoor@users.noreply.github.com');
 git('config','--local','user.useConfigOnly','true');
 const target=join(repo,'checkout.py'),source=readFileSync(join(root,'fixtures/external-validation/checkout.py'),'utf8');
 function commit(content,message){writeFileSync(target,content);git('add','checkout.py');git('commit','-qm',message);return git('rev-parse','HEAD').trim();}
 shas.A=commit(source,'Synthetic demonstration A: correct checkout deduplication');
 if(source.split("if old and variant=='dedupe':").length!==2)throw Error('Mutation anchor not unique');
 shas.B=commit(source.replace("if old and variant=='dedupe':","if old and variant=='repeat-write':"),'Synthetic demonstration B: seeded regression (do not publish)');
 // Prepare a correction patch in the isolated review copy, reset that copy to
 // B, then apply only after validation against the exact isolated B checkout.
 const corrected=source+'\n# Reviewed local demonstration correction.\n';
 writeFileSync(target,corrected);
 const patch=git('diff','--binary','--','checkout.py');
 const patchPath=join(out,'reviewed-correction.patch');writeFileSync(patchPath,patch);
 git('restore','--','checkout.py');git('apply','--check',patchPath);git('apply',patchPath);
 git('add','checkout.py');git('commit','-qm','Synthetic demonstration C: reviewed correction');shas.C=git('rev-parse','HEAD').trim();
 git('bundle','create',join(out,'synthetic-demo.bundle'),'--all');
 const runs=[];
 for(const [name,base,head,withhold,expected] of [['A-A','A','A',false,0],['A-B','A','B',false,10],['B-C','B','C',false,0],['A-C','A','C',false,0],['withheld','A','B',true,11]]){
   const run=spawnSync(process.execPath,[join(root,'scripts/atc-release-gate.mjs'),'--repo',repo,'--base',shas[base],'--head',shas[head],'--policy','examples/ci/commerce-policy.json','--out',join(out,name),...(withhold?['--withhold-candidate']:[])],{encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024});
   writeFileSync(join(out,name+'.log'),run.stdout+run.stderr);
   if(run.status!==expected)throw Error(name+' expected '+expected+' but got '+run.status+' '+run.stderr);
   const receipt=JSON.parse(readFileSync(join(out,name,'receipt.json'),'utf8'));
   runs.push({name,base:shas[base],head:shas[head],exit:run.status,finding:receipt.payload.evaluation.result.finding,receiptDigest:receipt.digest});
 }
 const original=runs.find(r=>r.name==='A-B');
 const review=spawnSync(process.execPath,[join(root,'scripts/atc-remediation.mjs'),'--repo',repo,'--original',join(out,'A-B'),'--receipt-digest',original.receiptDigest,'--correction',shas.C,'--policy','examples/ci/commerce-policy.json','--proposal',join(root,'examples/ci/commerce-remediation-proposal.json'),'--out',join(out,'remediation')],{encoding:'utf8',timeout:240000,maxBuffer:16*1024*1024});
 writeFileSync(join(out,'remediation.log'),review.stdout+review.stderr);
 if(review.status!==0)throw Error('Remediation expected 0 got '+review.status+' '+review.stderr);
 const summary={schemaVersion:1,shas,runs,remediation:JSON.parse(readFileSync(join(out,'remediation','remediation.json'),'utf8')).status};
 writeFileSync(join(out,'demo-result.json'),JSON.stringify(summary,null,2)+'\n');
 console.log(JSON.stringify(summary,null,2));
}finally{rmSync(repo,{recursive:true,force:true});}
