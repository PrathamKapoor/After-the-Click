// Controlled verified remediation from an already-reviewed correction revision.
// Never edits the supplied repository, creates a working-tree change, or pushes.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync,statSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const cliPath=existsSync(join(root,'scripts/atc-cli.js'))?join(root,'scripts/atc-cli.js'):join(root,'scripts/atc-cli.ts');
const hash=v=>createHash('sha256').update(v).digest('hex');
const safe=v=>String(v).replace(/[\r\n|<>\x00-\x1f]/g,' ').slice(0,500);
const args=process.argv.slice(2),o={};
try{
 while(args.length){const k=args.shift();if(!['--repo','--original','--receipt-digest','--correction','--policy','--proposal','--out'].includes(k)||!args.length||o[k])throw Error('Invalid remediation argument');o[k]=args.shift();}
 for(const key of ['--repo','--original','--receipt-digest','--correction','--policy','--proposal','--out'])if(!o[key])throw Error('Missing '+key);
 const repo=resolve(o['--repo']),original=resolve(o['--original']),out=resolve(o['--out']),policyPath=resolve(root,o['--policy']);
 const json=path=>{if(statSync(path).size>8*1024*1024)throw Error('Artifact too large');return JSON.parse(readFileSync(path,'utf8'))};
 const receiptPath=join(original,'receipt.json'),receipt=json(receiptPath),policy=json(policyPath),proposal=json(resolve(o['--proposal']));
 if(typeof proposal.hypothesis!=='string'||!proposal.hypothesis.trim()||proposal.hypothesis.length>1000||typeof proposal.regressionTest!=='string'||proposal.regressionTest.length>1000)throw Error('Provide a reviewed, bounded hypothesis and regression test candidate');
 const verified=spawnSync(process.execPath,[cliPath,'verify',receiptPath,'--expected-sha256',o['--receipt-digest']],{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024});
 if(verified.status!==0)throw Error('Original receipt failed anchored offline recomputation: '+verified.stderr);
 const input=receipt.payload.input,result=receipt.payload.evaluation.result,comparison=input.comparison;
 if(input.operation!=='reviewed-comparison'||result.comparisonDisposition!=='evaluated'||result.candidate.status!=='Refuted')throw Error('Original evidence must contain a reviewed contradiction');
 const configDigest=hash(readFileSync(policyPath));
 if(comparison.baseline.configDigest!==configDigest||comparison.candidate.configDigest!==configDigest)throw Error('Reviewed policy changed since contradiction');
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{maxBuffer:16*1024*1024,timeout:30000});
 const a=comparison.baseline.revision,b=comparison.candidate.revision,c=o['--correction'];
 for(const rev of [a,b,c])if(!/^[a-f0-9]{40,64}$/.test(rev)||git('rev-parse','--verify',rev+'^{commit}').toString().trim()!==rev)throw Error('Expected immutable source revision');
 for(const side of [comparison.baseline,comparison.candidate])if(hash(git('ls-tree','-r','--full-tree',side.revision))!==side.sourceDigest)throw Error('Original revision tree mismatch');
 if(c===b)throw Error('Correction must be a distinct reviewed revision');
 const affected=input.reviewed.obligations.flatMap((ob,i)=>{
   const candidate=result.candidate.clauses[i],baseline=result.baseline.clauses[i];
   if(candidate?.status!=='Refuted')return [];
   const selected=input.readbacks.filter(r=>r.revision===b&&r.sourceDigest===comparison.candidate.sourceDigest&&r.configDigest===configDigest&&comparison.candidate.cases.some(k=>k.scenario===r.scenario&&k.repetition===r.repetition&&k.logicalRequest===r.logicalRequest&&k.cutoffNs===r.cutoffNs));
   const witnesses=selected.flatMap(r=>r.reads.filter(read=>read.effect===ob.effect).map(read=>({scenario:r.scenario,repetition:r.repetition,logicalRequest:r.logicalRequest,recordIds:read.records,count:read.count,complete:read.complete,observedNs:read.observedNs})));
   const sourceLocations=(policy.sourceMapping??[]).filter(m=>m.obligationId===ob.id);
   return [{obligationId:ob.id,promise:sourceLocations[0]?.promise??ob.text,expected:ob.predicate,baselineStatus:baseline?.status,candidateStatus:candidate.status,witnesses,sourceLocations}];
 });
 if(!affected.length||affected.some(f=>!f.witnesses.length))throw Error('No bound contradictory witness rows');
 const patch=git('diff','--binary',b,c,'--');if(!patch.length)throw Error('Correction has no source changes');
 mkdirSync(out);writeFileSync(join(out,'proposed-correction.patch'),patch,{flag:'wx'});
 // Preserve the original artifact bytes. These are never overwritten by reruns.
 writeFileSync(join(out,'original-contradiction.receipt.json'),readFileSync(receiptPath),{flag:'wx'});
 const rerun=(name,base,head,withhold=false)=>{
   const directory=join(out,name);
   const run=spawnSync(process.execPath,[join(root,'scripts/atc-release-gate.mjs'),'--repo',repo,'--base',base,'--head',head,'--policy',o['--policy'],'--out',directory,...(withhold?['--withhold-candidate']:[])],{encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024});
   if(![0,10,11].includes(run.status))throw Error('Remediation rerun failed: '+run.stderr);
   const artifact=json(join(directory,'gate-result.json')),r=json(join(directory,'receipt.json'));
   return {receiptDigest:r.digest,finding:r.payload.evaluation.result.finding,baselineStatus:r.payload.evaluation.result.baseline.status,candidateStatus:r.payload.evaluation.result.candidate.status,comparisonDisposition:r.payload.evaluation.result.comparisonDisposition,exit:artifact.evaluatorExit,gateExit:run.status,artifact:name+'/receipt.json'};
 };
 const correction=rerun('correction',b,c),control=rerun('control',a,c),withheld=rerun('withheld',b,c,true);
 const correctedReceipt=json(join(out,'correction','receipt.json')).payload.evaluation.result;
 const repeatedOriginal=affected.every(f=>{
   const i=input.reviewed.obligations.findIndex(x=>x.id===f.obligationId);
   return correctedReceipt.baseline.clauses[i]?.status==='Refuted'&&correctedReceipt.candidate.clauses[i]?.status==='Supported in tested cases';
 });
 const passed=correction.exit===0&&control.exit===0&&withheld.exit===11&&correction.finding==='Possible fix in tested cases'&&repeatedOriginal&&correction.comparisonDisposition==='evaluated'&&control.comparisonDisposition==='evaluated';
 const report={schemaVersion:1,status:passed?'verified-in-tested-scope':'unresolved',original:{receiptDigest:receipt.digest,revisions:{baseline:a,candidate:b},affected,artifact:'original-contradiction.receipt.json'},proposal:{hypothesis:proposal.hypothesis,label:'unverified hypothesis',sourceLocations:affected.flatMap(x=>x.sourceLocations),patchDigest:hash(patch),patchArtifact:'proposed-correction.patch',reviewedCorrectionRevision:c,regressionTest:proposal.regressionTest,application:'Already-reviewed immutable correction; no repository edits by remediation CLI.'},reverification:{correction,control,withheld,repeatedOriginalContradiction:repeatedOriginal},limitations:['The hypothesis is not a verified causal explanation.','Receipt anchoring verifies the supplied evaluation, not external collector authenticity.','Only reviewed durable counts in tested scope are supported; changes outside the target, response equivalence, delivery and production behaviour are unverified.']};
 writeFileSync(join(out,'remediation.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 const summary=['# Verified remediation', '', 'Status: **'+report.status+'**','',...affected.flatMap(f=>['- Promise: '+safe(f.promise),'  - Expected: '+safe(JSON.stringify(f.expected)),'  - Candidate observed: '+f.witnesses.map(w=>w.count).join(', ')+' scoped records']), '', 'Hypothesis (not proven): '+safe(proposal.hypothesis),'Test candidate: '+safe(proposal.regressionTest),'','Original receipt: `'+receipt.digest+'`','Correction: `'+correction.receiptDigest+'` — '+safe(correction.finding),'Reference→correction: `'+control.receiptDigest+'` — '+safe(control.finding),'Withheld negative control: `'+withheld.receiptDigest+'` — '+safe(withheld.finding),'','The original and corrected investigations are retained separately. No automatic edits were made to the supplied repository.'];
 writeFileSync(join(out,'remediation.md'),summary.join('\n')+'\n',{flag:'wx'});
 console.log(summary.join('\n'));process.exitCode=passed?0:11;
}catch(error){console.error(error.message);process.exitCode=2;}
