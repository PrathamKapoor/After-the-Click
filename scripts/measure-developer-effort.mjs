#!/usr/bin/env node
/** Reproducible artifact/command count, not a human productivity experiment.
 * Runs only the committed synthetic commerce target and static onboarding.
 * Does not read the expected-outcome key, private data or external services. */
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {cpus,totalmem,release} from 'node:os';
import {createHash} from 'node:crypto';
import {proposeOnboarding} from '../src/platform/onboarding-proposal.ts';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),'utf8');
const targetPath='fixtures/external-validation/checkout.py';
const source=read(targetPath);
const selectedDir=join(root,'fixtures/external-validation');
const input=text=>[{path:'checkout.py',content:text}];
const digest=text=>createHash('sha256').update(text).digest('hex');
const countMatches=(text,needle)=>text.split(needle).length-1;
const loc=path=>{const text=read(path),lines=text.replace(/\r\n/g,'\n').trimEnd().split('\n');return {path,physicalLines:lines.length,nonblankLines:lines.filter(line=>line.trim()).length,sha256:digest(text)};};
const git=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'});
const cold=[];let proposal;
for(let i=0;i<5;i++){
  const begin=performance.now();const run=spawnSync(process.execPath,['scripts/atc-onboard.mjs',selectedDir,'checkout.py'],{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024});
  cold.push({elapsedMs:performance.now()-begin,exitCode:run.status,error:run.error?.message??null});
  if(run.status!==0)throw Error('Cold proposal failed: '+run.stderr?.slice(0,300));
  const parsed=JSON.parse(run.stdout);if(proposal&&JSON.stringify(parsed)!==JSON.stringify(proposal))throw Error('Non-deterministic static proposals');proposal=parsed;
}
const warm=[];for(let i=0;i<40;i++){const begin=performance.now();const parsed=proposeOnboarding(input(source));warm.push(performance.now()-begin);if(JSON.stringify(parsed)!==JSON.stringify(proposal))throw Error('Warm proposal differs from fresh process');}
const sorted=[...warm].sort((a,b)=>a-b);const quantile=p=>sorted[Math.ceil(p*sorted.length)-1];
const renamed=source.replaceAll('purchases','purchase_records');
const wording=source.replaceAll('Checkout completed','Checkout received; check your order before retrying');
const schemaProposal=proposeOnboarding(input(renamed)),promiseProposal=proposeOnboarding(input(wording));
const alteredMappings=(changed)=>Object.keys(proposal.fields).filter(k=>JSON.stringify(proposal.fields[k].value)!==JSON.stringify(changed.fields[k].value));
const baselineScript='scripts/validate-external-baselines.mjs', sharedFixture='scripts/external-validation-fixture.mjs', atcHarness='scripts/validate-external-platform.mjs', adapter='fixtures/external-validation/attempts.mjs';
const conventionalFiles=[baselineScript,sharedFixture], atcFiles=[atcHarness,adapter];
const refs=(paths,needle)=>paths.map(path=>({path,matchingLiteralOccurrences:countMatches(read(path),needle)}));
const tmp=mkdtempSync(join(tmpdir(),'atc-effort-'));let baseline;
try{
  const resultPath=join(tmp,'baseline.json');const begin=performance.now();const run=spawnSync(process.execPath,[baselineScript,resultPath],{cwd:root,encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024});
  const details=run.status===0?JSON.parse(readFileSync(resultPath,'utf8')):null;
  baseline={command:'node scripts/validate-external-baselines.mjs OUTPUT.json',totalElapsedMs:performance.now()-begin,exitCode:run.status,error:run.error?.message??null,results:details?.results.map(r=>({id:r.id,setupMs:r.setupMs,httpMs:r.httpMs,sqlMs:r.sqlMs,httpVerdict:r.httpVerdict,httpIdentityVerdict:r.httpIdentityVerdict,sqlVerdict:r.sqlVerdict}))??[]};
  if(run.status!==0)process.exitCode=1;
}finally{rmSync(tmp,{recursive:true,force:true});}
const unknown=Object.entries(proposal.fields).filter(([,field])=>field.value===null).map(([key])=>key);
const proposed=Object.entries(proposal.fields).filter(([,field])=>field.value!==null).map(([key])=>key);
const report={version:1,scope:'Machine-assisted artifact inventory and locally measured execution; human productivity NOT MEASURED.',revision:git.status===0?git.stdout.trim():null,environment:{node:process.version,platform:process.platform,arch:process.arch,kernel:release(),cpu:cpus()[0]?.model,logicalCpus:cpus().length,memoryBytes:totalmem()},source:{path:targetPath,sha256:digest(source),synthetic:true},
  proposal:{command:'node scripts/atc-onboard.mjs fixtures/external-validation checkout.py',commandsPerInvocation:1,proposedFieldCount:proposed.length,proposedFields:proposed,unknownFieldCount:unknown.length,unknownFields:unknown,missingPrerequisites:proposal.missingPrerequisites,reviewedFieldCount:0,consent:false,executableBindingGenerated:proposal.bindingDraft.collectorConfig!==null,definition:'Counts top-level proposal.fields keys; unknown fields need input/review, but proposed fields also need review. This is not a full job configuration count.',coldStartupIncludingImportAndSerialization:{n:cold.length,samples:cold,medianMs:[...cold.map(x=>x.elapsedMs)].sort((a,b)=>a-b)[2],p95Ms:null},warmInProcessStaticMapping:{n:warm.length,samplesMs:warm,medianMs:(sorted[19]+sorted[20])/2,p95Ms:quantile(.95),p95Method:'nearest-rank descriptive, no CI or cross-machine inference'}},
  authoredArtifacts:{definition:'Physical and nonblank LOC from existing committed artifacts; includes comments and orchestration, excludes generated files and libraries. Shared target lifecycle inventoried separately; not newly authored human LOC.',conventionalCustomVerification:[loc(baselineScript)],sharedTargetLifecycle:loc(sharedFixture),atcHarness:[loc(atcHarness)],atcHistoricalExplicitStimulus:[loc(adapter)],note:'The ATC integration harness contains auth/API orchestration, not solely assertions. New independent direct runner may avoid the historical explicit adapter; do not compare total lines as claimed savings.'},
  baseline,maintenance:{status:'Static counterfactual only; source copies not executed or published.',schemaRename:{change:'purchases -> purchase_records',editedSourceOccurrences:countMatches(source,'purchases'),snapshotChanged:proposal.revisionDigest!==schemaProposal.revisionDigest,scriptHashChanged:proposal.fields.scriptSha256.value!==schemaProposal.fields.scriptSha256.value,proposalChangedFields:alteredMappings(schemaProposal),conventionalLiteralSites:refs(conventionalFiles,'purchases'),atcHarnessLiteralSites:refs(atcFiles,'purchases'),workflowSteps:{conventional:['Modify target schema and query','Update query/table mappings in fixture helper','Rerun and inspect SQL/HTTP results'],atc:['Import new source revision','Review new table and exact scope; recompute/approve binding','Execute investigation and inspect evidence']},stepsArePlannedNotTimed:true},promiseChange:{change:'Checkout completed -> Checkout received; check your order before retrying',editedSourceOccurrences:countMatches(source,'Checkout completed'),snapshotChanged:proposal.revisionDigest!==promiseProposal.revisionDigest,proposalChangedFields:alteredMappings(promiseProposal),proposalPromiseBefore:proposal.fields.promise.value,proposalPromiseAfter:promiseProposal.fields.promise.value,conventionalLiteralSites:refs(conventionalFiles,'Checkout completed'),atcHarnessLiteralSites:refs(atcFiles,'Checkout completed'),workflowSteps:{conventional:['Agree changed product wording and its semantics','Update test assertion where appropriate','Rerun relevant test and inspect result'],atc:['Import revision and review source wording manually if unknown','Review new or changed promise and obligation; approve scope','Execute relevant investigation and inspect evidence']},stepsArePlannedNotTimed:true}},
  evidenceParity:{baseline:'Same committed synthetic target and request identity; conventional baseline reads scoped relational SQL and HTTP; withheld or conflicting evidence yields unresolved under baseline evidence mapping.',atc:'Static proposal only measured here; separate integration acceptance must establish end-to-end runtime with equivalent scope.',affectedInstruction:'Conventional authored assertion explicitly compares exact response message; static proposal cannot find a user-facing Python promise, so a human must review it; no superiority claimed.',incompleteEvidence:'Conventional baseline deliberately abstains for cases without full evidence; ATC proposal lists missing prerequisites but does not emit behavioural verdicts.',humanStudy:'NOT EXECUTED; see blank protocol and forms.'}};
const output=JSON.stringify(report,null,2)+'\n';if(process.argv[2])writeFileSync(process.argv[2],output);else process.stdout.write(output);
