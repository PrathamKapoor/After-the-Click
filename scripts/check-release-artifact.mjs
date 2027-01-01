// Read-only, exact-SHA local analogue of the prepared workflow artifact check.
import {readFileSync,lstatSync,statSync,realpathSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,relative,isAbsolute,sep,resolve} from 'node:path';
import {buildSavedReport} from './atc-report.mjs';
import {receiptViews} from './atc-gate-views.mjs';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as eq} from 'node:util';
const root=fileURLToPath(new URL('../',import.meta.url)),[dir,base,head,...extra]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex'),hex=/^[a-f0-9]{64}$/;
const check=(v,m)=>{if(!v)throw Error(m);};
try{
 check([base,head].every(v=>/^[a-f0-9]{40}$/.test(v))&&(extra.length===0||extra.length===2&&extra[0]==='--policy'),'Specify evidence directory, exact baseline/candidate SHA and optional --policy TRUSTED_JSON');
 const has=n=>{try{lstatSync(join(dir,n));return true;}catch(e){if(e&&e.code==='ENOENT')return false;throw e;}};const read=n=>{const f=join(dir,n),s=lstatSync(f);check(s.isFile()&&s.size<=8*1024*1024,'Invalid '+n);return readFileSync(f);};
 const json=n=>JSON.parse(read(n));
 // An explicit policy comes from the trusted baseline installation, never from
 // the artifact. Without it only fail-closed results are eligible for this check.
 let policy=null,policyDigest=null,collectorDigest=null;
 if(extra.length){
   const canonicalRoot=realpathSync(root);
   const contained=p=>{check(typeof p==='string'&&p.length>0,'Invalid trusted policy or collector path');const f=realpathSync(resolve(canonicalRoot,p)),rel=relative(canonicalRoot,f);check(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)&&statSync(f).isFile(),'Trusted policy/collector escapes installation or is not a file');return f;};
   const policyFile=contained(extra[1]);check(statSync(policyFile).size<=65536,'Policy too large');
   const bytes=readFileSync(policyFile);policy=JSON.parse(bytes);policyDigest=sha(bytes);
   check(policy.schemaVersion===1&&['fail','warn'].includes(policy.gate?.contradicted)&&['fail','warn'].includes(policy.gate?.unresolved),'Invalid reviewed gate policy');
   collectorDigest=sha(readFileSync(contained(policy.collectorPath)));
 }
 if(has('receipt.json')){
   const receipt=json('receipt.json'),gate=json('gate-result.json'),r=buildSavedReport([dir,'--expected-sha256',receipt.digest],existsSync(fileURLToPath(new URL('./atc-cli.js',import.meta.url)))?'atc-cli.js':'atc-cli.ts');
   check(r.baseline===base&&r.candidate===head,'Artifact does not describe the requested revision pair');
   const {input,evaluation:{result:evaluation}}=receipt.payload;
   // Receipt was independently recomputed by buildSavedReport above; use exactly
   // the same status rules as atc-cli.ts. Never trust the mutable gate summary.
   const evaluatorExit=evaluation.candidate?.status==='Refuted'?10:evaluation.finding==='Unresolved comparison'||evaluation.comparisonDisposition!=='evaluated'||evaluation.candidate?.status==='Unresolved'?11:0;
   check(hex.test(gate.policyDigest)&&hex.test(gate.collectorDigest)&&['baseline','candidate'].every(k=>input.comparison[k].configDigest===gate.policyDigest),'Gate policy provenance disagrees with receipt');
   if(policy)check(policyDigest===gate.policyDigest&&collectorDigest===gate.collectorDigest&&eq(policy.reviewed,input.reviewed)&&policy.project===input.comparison.project&&policy.action===input.comparison.action&&policy.policy===input.comparison.policy&&policy.targetPath===gate.targetPath&&eq(policy.sourceMapping??[],gate.sourceMapping),'Trusted policy or collector differs from receipt or gate');
   const decision=evaluatorExit===10?(policy?.gate.contradicted??'fail'):evaluatorExit===11?(policy?.gate.unresolved??'fail'):'pass',gateExit=decision==='fail'?evaluatorExit:0;
   check(gate.evaluatorExit===evaluatorExit&&gate.gateDecision===decision&&gate.gateExit===gateExit,'Gate decision/exit disagrees with recomputed receipt and reviewed policy');
   check(gate.targetPath===gate.impact?.reviewedTarget&&Array.isArray(gate.impact?.otherChangedPaths)&&Array.isArray(gate.sourceMapping),'Invalid declared gate provenance');
   // Canonical gate-mode representation: gate-result.json persists gateMode
   // from the trusted policy at generation time. For historical artifacts
   // that predate this field, derive it from the trusted --policy (never
   // from the candidate-provided artifact) so the reconstructed summary
   // agrees with the originally generated summary.
   if (!gate.gateMode && policy) gate.gateMode = policy.gate;
   const views=receiptViews(receipt,gate),summary=read('summary.md').toString('utf8');
   check(eq(json('findings.json'),views.findings)&&[views.summary,receiptViews(receipt,gate,'js').summary].includes(summary),'Findings or summary disagrees with recomputed receipt and reported provenance');
   console.log(JSON.stringify({schemaVersion:1,kind:'recomputed-local-artifact',base,head,receiptDigest:r.receiptDigest,evaluatorExit,gateDecision:decision,gateExit,policyChecked:!!policy,scope:'offline receipt recomputation and revision/status/view consistency; reported impact and raw provenance not independently authenticated; no hosted job or current authority'}));
 }else{
   const p=json('preflight-result.json');check(['incompatible','unsupported'].includes(p.decision)&&p.exit===11&&p.targetLaunches===0&&p.verdict===null&&p.declarations?.base?.revision===base&&p.declarations?.head?.revision===head&&!has('gate-result.json')&&!has('findings.json')&&!has('input.json'),'No verifiable comparison or revision-bound zero-execution preflight');
   if(policy)check(p.policyDigest===policyDigest,'Preflight policy digest disagreement');
   check(Array.isArray(p.reasons)&&p.reasons.length>0&&p.reasons.every(v=>typeof v==='string'&&v.length<=500&&!/[\r\n]/.test(v))&&read('summary.md').toString('utf8')==='## Verification not executed\n\n'+p.decision+': '+p.reasons.join('; ')+'. No target launched, no behavioral verdict.\n','Nonexecution summary disagrees with preflight');
   console.log(JSON.stringify({schemaVersion:1,kind:'nonexecution',base,head,targetLaunches:0,behavioralVerdict:null,policyChecked:!!policy}));
 }
}catch(e){console.error(e.message);process.exitCode=3;}
