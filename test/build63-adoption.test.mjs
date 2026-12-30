import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),go=(script,args,cwd=root)=>spawnSync(process.execPath,[join(root,'scripts',script),...args],{cwd,encoding:'utf8',timeout:60000});
test('quickstart runs an external synthetic repo, refuses implicit execution or overwrite, and exports only bounded historical facts',()=>{
 const home=mkdtempSync(join(tmpdir(),'atc63 with spaces ')),dir=join(home,'case'),report=join(dir,'redacted report');
 try{
  assert.equal(go('atc.mjs',['quickstart',dir]).status,2);assert.equal(existsSync(dir),false);
  const r=go('atc.mjs',['quickstart',dir,'--approve-local-synthetic'],home);assert.equal(r.status,0,r.stderr);
  const j=JSON.parse(r.stdout);assert.equal(j.gateExit,10);assert.ok(j.quickstartVerified);assert.equal(go('atc.mjs',['quickstart',dir,'--approve-local-synthetic']).status,2);
  const saved=JSON.parse(readFileSync(join(report,'report.json')));assert.equal(saved.verifiedLive,false);assert.equal(saved.clauses[1].candidate,'Refuted');
  const html=readFileSync(join(report,'index.html'),'utf8');assert.match(html,/Recorded local finding/);assert.doesNotMatch(html,/synthetic consumer|SELECT|<script/i);
  const evidence=join(dir,'evidence'),dest=join(home,'not created'),verified=go('check-release-artifact.mjs',[evidence,j.baseline,j.candidate]);assert.equal(verified.status,0,verified.stderr);
  assert.equal(go('check-release-artifact.mjs',[evidence,j.candidate,j.baseline]).status,3);
  const checked=(...flags)=>go('check-release-artifact.mjs',[evidence,j.baseline,j.candidate,...flags]);
  const policy=['--policy','examples/ci/release-policy.json'];assert.equal(checked(...policy).status,0);assert.equal(checked('--policy','examples/ci/release-policy-warning.json').status,3);
  const gatePath=join(evidence,'gate-result.json'),gateBytes=readFileSync(gatePath),gate=JSON.parse(gateBytes);
  for(const patch of [{evaluatorExit:0,gateDecision:'pass',gateExit:0},{gateDecision:'warn',gateExit:0},{evaluatorExit:11},{gateExit:0}]){
   writeFileSync(gatePath,JSON.stringify({...gate,...patch}));assert.equal(checked().status,3);assert.equal(checked(...policy).status,3);
  }writeFileSync(gatePath,gateBytes);
  const summaryPath=join(evidence,'summary.md'),summaryBytes=readFileSync(summaryPath);
  writeFileSync(summaryPath,summaryBytes.toString().replace('**FAIL**','**PASS**'));assert.equal(checked(...policy).status,3);writeFileSync(summaryPath,summaryBytes);
  const findingsPath=join(evidence,'findings.json'),findingsBytes=readFileSync(findingsPath),findings=JSON.parse(findingsBytes);
  findings.findings[1].candidateStatus='Supported in tested cases';writeFileSync(findingsPath,JSON.stringify(findings));assert.equal(checked(...policy).status,3);writeFileSync(findingsPath,findingsBytes);
  assert.equal(checked(...policy).status,0);

  assert.equal(go('atc.mjs',['report',evidence,'--html',dest]).status,2);assert.equal(go('atc.mjs',['report',evidence,'--expected-sha256','0'.repeat(64),'--html',dest]).status,3);assert.equal(existsSync(dest),false);
  const p=join(evidence,'input.json'),i=JSON.parse(readFileSync(p));i.comparison.action='changed';writeFileSync(p,JSON.stringify(i));assert.equal(go('atc.mjs',['report',evidence]).status,3);
 }finally{rmSync(home,{force:true,recursive:true});}
});
test('device diagnostic does not expose credential values, checks loopback only',()=>{
 const c=spawnSync(process.execPath,[join(root,'scripts/atc.mjs'),'doctor'],{env:{...process.env,GOOGLE_CLIENT_SECRET:'TEST-VALUE-NOT-FOR-EXPORT'},encoding:'utf8',timeout:15000});
 assert.equal(c.status,0,c.stderr);const parsed=JSON.parse(c.stdout);assert.equal(parsed.device.nodeArch,process.arch);assert.equal(parsed.device.port.port,4174);assert.doesNotMatch(c.stdout,/TEST-VALUE-NOT-FOR-EXPORT/);
});

test('nonexecuted preflight must bind both actual declaration revisions, not a receipt',()=>{
 const dir=mkdtempSync(join(tmpdir(),'atc no execution ')),base='a'.repeat(40),head='b'.repeat(40);
 try{writeFileSync(join(dir,'summary.md'),'## Verification not executed\n\nunsupported: Missing runtime. No target launched, no behavioral verdict.\n');writeFileSync(join(dir,'preflight-result.json'),JSON.stringify({version:1,exit:11,decision:'unsupported',reasons:['Missing runtime'],targetLaunches:0,verdict:null,declarations:{base:{revision:base},head:{revision:head}}}));const yes=go('check-release-artifact.mjs',[dir,base,head]);assert.equal(yes.status,0,yes.stderr);assert.equal(JSON.parse(yes.stdout).behavioralVerdict,null);assert.equal(go('check-release-artifact.mjs',[dir,head,base]).status,3);}finally{rmSync(dir,{force:true,recursive:true});}
});
