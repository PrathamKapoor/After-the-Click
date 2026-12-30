// Run from a TRUSTED checkout. Never load candidate policy or collector code.
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const trustedRoot=fileURLToPath(new URL('../',import.meta.url));
const sha = v=>createHash('sha256').update(v).digest('hex');
const text=(s)=>String(s).replace(/[\r\n|<>\x00-\x1f]/g,' ').slice(0,300);
const args=process.argv.slice(2), options={};
let temp;
try{
while(args.length){const k=args.shift();if(k==='--withhold-candidate'){options.withhold=true;continue;}if(!['--repo','--base','--head','--policy','--out'].includes(k)||!args.length||options[k])throw Error('Usage: atc-release-gate.mjs --repo REPOSITORY --base SHA --head SHA --policy TRUSTED_POLICY --out NEW_DIRECTORY [--withhold-candidate]');options[k]=args.shift();}
  for(const k of ['--repo','--base','--head','--policy','--out']) if(!options[k]) throw Error('Missing '+k);
  const repo=resolve(options['--repo']), out=resolve(options['--out']);
  const git=(...argv)=>execFileSync('git',['-C',repo,...argv],{maxBuffer:16*1024*1024,timeout:30000});
  function pathInRoot(path){const p=realpathSync(resolve(trustedRoot,path)),r=relative(realpathSync(trustedRoot),p);if(r.startsWith('..')||isAbsolute(r))throw Error('Policy and collector must be in trusted checkout');return p;}
  const policyPath=pathInRoot(options['--policy']);
  const bytes=readFileSync(policyPath);if(bytes.length>65536)throw Error('Policy too large');
  const p=JSON.parse(bytes),configDigest=sha(bytes);
  if(p.schemaVersion!==1||!['fail','warn'].includes(p.gate?.contradicted)||!['fail','warn'].includes(p.gate?.unresolved))throw Error('Invalid policy gate configuration');
  if(typeof p.targetPath!=='string'||! /^[a-zA-Z0-9_./-]+\.mjs$/.test(p.targetPath)||p.targetPath.startsWith('/')||p.targetPath.split('/').includes('..'))throw Error('Invalid target path');
  if(!Array.isArray(p.reviewed?.requiredCases)||!p.reviewed.requiredCases.length||p.reviewed.requiredCases.length>10)throw Error('Require 1–10 reviewed cases');
  const collectorPath=pathInRoot(p.collectorPath), {collect}=await import(pathToFileURL(collectorPath).href);
  const collectorDigest=sha(readFileSync(collectorPath));
  temp=mkdtempSync(join(tmpdir(),'atc-release-gate-'));mkdirSync(out);
  const input={schemaVersion:2,operation:'reviewed-comparison',comparison:{schemaVersion:1,project:p.project,action:p.action,policy:p.policy},reviewed:p.reviewed,readbacks:[]};
  const provenance={policyDigest:configDigest,collectorDigest,targetPath:p.targetPath,scope:'Trusted local integration collector; no authentication from candidate output; not hostile code containment.',runs:[]};
  for (const [side,k] of [['baseline','--base'],['candidate','--head']]) {
    const revision=options[k];if(!/^[a-f0-9]{40,64}$/.test(revision)||git('rev-parse','--verify',revision+'^{commit}').toString().trim()!==revision)throw Error('Use full immutable commit SHA for '+side);
    const sourceDigest=sha(git('ls-tree','-r','--full-tree',revision)); // digest of the exact Git tree manifest
    const blob=git('show',revision+':'+p.targetPath);if(blob.length>1048576)throw Error('Target exceeds 1 MiB');
    const source={revision,sourceDigest,configDigest,adapter:p.adapter,cases:[]};
    input.comparison[side]=source;
    for(const coordinate of p.reviewed.requiredCases){
      const directory=mkdtempSync(join(temp,side+'-')),sourcePath=join(directory,'target.mjs');
      writeFileSync(sourcePath,blob,{flag:'wx'});
      const {bindings,readback,observed}=await collect({sourcePath,directory,coordinate,side,withhold:options.withhold===true});
      source.cases.push({...coordinate,...bindings});
      if(readback)input.readbacks.push({project:p.project,action:p.action,revision,sourceDigest,configDigest,...coordinate,logicalRequest:bindings.logicalRequest,cutoffNs:bindings.cutoffNs,...readback});
      provenance.runs.push({side,revision,sourceDigest,targetDigest:sha(blob),coordinate,observed});
    }
  }
  const inputPath=join(out,'input.json'),receiptPath=join(out,'receipt.json');
  writeFileSync(inputPath,JSON.stringify(input,null,2)+'\n',{flag:'wx'});
  const result=spawnSync(process.execPath,[join(trustedRoot,'scripts/atc-cli.ts'),'compare',inputPath,'--trusted-readback','--output',receiptPath],{encoding:'utf8',timeout:30000,maxBuffer:16*1024*1024});
  if(![0,10,11].includes(result.status))throw Error('Portable CLI failed ('+result.status+'): '+result.stderr);
  const receipt=JSON.parse(readFileSync(receiptPath,'utf8')), evaluation=receipt.payload.evaluation.result;
  const decision=result.status===10?p.gate.contradicted:result.status===11?p.gate.unresolved:'pass';
  writeFileSync(join(out,'gate-result.json'),JSON.stringify({...provenance,evaluatorExit:result.status,gateDecision:decision,gateExit:decision==='fail'?result.status:0,receiptDigest:receipt.digest},null,2)+'\n',{flag:'wx'});
  const summary=['## After the Click — '+text(evaluation.finding),'','Gate: **'+decision.toUpperCase()+'** (evaluator exit '+result.status+')','','Baseline: `'+input.comparison.baseline.revision+'`','Candidate: `'+input.comparison.candidate.revision+'`','','| Reviewed obligation | Baseline | Candidate |','|---|---|---|'];
  for(const [i,ob] of p.reviewed.obligations.entries())summary.push('| '+text(ob.text)+' | '+text(evaluation.baseline.clauses[i]?.status??'Unresolved')+' | '+text(evaluation.candidate.clauses[i]?.status??'Unresolved')+' |');
  summary.push('','### Independent durable readback','| Release | Effect | Record count |','|---|---|---|');
  for(const side of ['baseline','candidate']) {const s=input.comparison[side],rs=input.readbacks.filter(r=>r.revision===s.revision&&s.cases.some(c=>c.cutoffNs===r.cutoffNs));if(!rs.length)summary.push('| '+side+' | Unavailable | Unknown |');for(const r of rs)for(const read of r.reads)summary.push('| '+side+' | '+text(read.effect)+' | '+read.count+' |');}
  summary.push('','Artifacts: `input.json`, `receipt.json` and `gate-result.json` (download the after-the-click-evidence artifact).','Receipt SHA-256: `'+receipt.digest+'`','','Reproduce offline: `node scripts/atc-cli.ts compare input.json --trusted-readback`','', 'A receipt records a scoped evaluation; its digest alone does not authenticate evidence. No email delivery claim.');
  writeFileSync(join(out,'summary.md'),summary.join('\n')+'\n',{flag:'wx'});
  console.log(summary.join('\n'));process.exitCode=decision==='fail'?result.status:0;
}catch(error){console.error(error.message);process.exitCode=2;}finally{if(temp)rmSync(temp,{force:true,recursive:true});}
