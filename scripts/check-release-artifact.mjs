// Read-only, exact-SHA local analogue of the prepared workflow artifact check.
import {readFileSync,existsSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {buildSavedReport} from './atc-report.mjs';
import {fileURLToPath} from 'node:url';
const [dir,base,head]=process.argv.slice(2);try{
 if(process.argv.length!==5||![base,head].every(v=>/^[a-f0-9]{40}$/.test(v)))throw Error('Specify evidence directory and exact baseline/candidate SHA');
 const has=n=>existsSync(join(dir,n));const read=n=>{const f=join(dir,n),s=lstatSync(f);if(!s.isFile()||s.size>8e6)throw Error('Invalid '+n);return JSON.parse(readFileSync(f));};
 if(has('receipt.json')){
 const receipt=read('receipt.json'),r=buildSavedReport([dir,'--expected-sha256',receipt.digest],existsSync(fileURLToPath(new URL('./atc-cli.js',import.meta.url)))?'atc-cli.js':'atc-cli.ts');
 if(r.baseline!==base||r.candidate!==head)throw Error('Artifact does not describe the requested revision pair');
 console.log(JSON.stringify({schemaVersion:1,kind:'recomputed-local-artifact',base,head,receiptDigest:r.receiptDigest,scope:'receipt recomputation and CI revision binding; not proof of a hosted job or external authenticity'}));
 }else{const p=read('preflight-result.json');if(!['incompatible','unsupported'].includes(p.decision)||p.exit!==11||p.targetLaunches!==0||p.verdict!==null||p.declarations?.baseline?.revision!==base||p.declarations?.candidate?.revision!==head)throw Error('No verifiable comparison or revision-bound zero-execution preflight');
 console.log(JSON.stringify({schemaVersion:1,kind:'nonexecution',base,head,targetLaunches:0,behavioralVerdict:null}));}
}catch(e){console.error(e.message);process.exitCode=3;}
