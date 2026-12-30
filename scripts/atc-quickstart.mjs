// Generate ONLY a new synthetic consumer. Nothing runs until explicit consent.
import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,copyFileSync} from 'node:fs';
import {resolve,join,relative,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url)),began=performance.now();
export function quickstart(args){
 if(args.length!==2||args[1]!=='--approve-local-synthetic'||args[0].startsWith('-'))throw Error('quickstart NEW_DIRECTORY --approve-local-synthetic (bundled example only)');
 const out=resolve(args[0]);mkdirSync(out);const repo=join(out,'synthetic consumer');mkdirSync(repo);
 const launch=(cmd,argv,cwd,expect=0)=>{const r=spawnSync(cmd,argv,{cwd,env:process.env,encoding:'utf8',timeout:90000,maxBuffer:4e6,windowsHide:true});if(r.status!==expect)throw Error('Quickstart stopped: '+(r.error?.message??r.stderr.slice(-500))+' (exit '+r.status+')');return r.stdout;};
 const git=(...a)=>launch('git',['-C',repo,...a],repo).trim();
 git('init','-q');git('config','--local','user.name','After the Click synthetic fixture');git('config','--local','user.email','synthetic@example.invalid');git('config','--local','commit.gpgsign','false');
 const policyRel='examples/ci/release-policy.json',policy=JSON.parse(readFileSync(join(root,policyRel),'utf8')),target=join(repo,policy.targetPath);
 mkdirSync(dirname(target),{recursive:true});copyFileSync(join(root,policy.targetPath),target);const original=readFileSync(target,'utf8');
 git('add','--',policy.targetPath);git('commit','-qm','Synthetic control: one job per logical request');const base=git('rev-parse','HEAD');
 const mutant=original.replace('if (saved.changes === 1) db.prepare(', 'if (saved.changes >= 0) db.prepare(');
 if(mutant===original)throw Error('Bundled synthetic mutation no longer applies');
 writeFileSync(target,mutant);git('add','--',policy.targetPath);git('commit','-qm','Synthetic regression: duplicate confirmation job after retry');const head=git('rev-parse','HEAD');
 const cli=(args,exit=0)=>launch(process.execPath,[join(root,'scripts/atc.mjs'),...args],out,exit);
 const cfg=join(out,'project.json'),re=join(out,'review.json');cli(['init',cfg]);const c=JSON.parse(readFileSync(cfg));
 Object.assign(c,{repository:relative(out,repo),sourceRevision:base,candidateRevision:head,trustedPolicyRoot:root,policy:policyRel,output:'evidence'});
 Object.assign(c.reviewed,{interactions:[policy.action],obligations:policy.reviewed.obligations,collectorMappings:[{collectorPath:policy.collectorPath}],experimentCapabilities:['retry'],failureBudget:{maxCases:1,maxRuns:2}});
 writeFileSync(cfg,JSON.stringify(c,null,2)+'\n');const digest=createHash('sha256').update(readFileSync(cfg)).digest('hex');
 const proposal=JSON.parse(cli(['discover',repo,policy.targetPath]));writeFileSync(join(out,'static-proposal.json'),JSON.stringify(proposal,null,2)+'\n',{flag:'wx'});
 const review=JSON.parse(cli(['review',cfg,'--approve-digest',digest,'--out',re]));if(review.configDigest!==digest)throw Error('Config review binding missing');
 cli(['investigate',cfg,re,'--trusted-local'],10);
 const evidence=join(out,'evidence'),receipt=JSON.parse(readFileSync(join(evidence,'receipt.json')));
 const report=JSON.parse(cli(['report',evidence,'--expected-sha256',receipt.digest,'--bundle',join(out,'redacted report')]));
 if(!report.clauses.some(c=>c.baseline==='Supported in tested cases'&&c.candidate==='Refuted'))throw Error('Expected synthetic regression not observed');
 return {schemaVersion:1,scope:'new trusted synthetic local consumer only',quickstartVerified:true,elapsedMs:Math.round(performance.now()-began),gateExit:10,receiptDigest:receipt.digest,baseline:base,candidate:head,report:'redacted report/index.html',externalPublication:false,note:'The demo succeeds when the gate detects the intentional regression. Keep a separate copy of the digest before sharing evidence.'};
}
