import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
// Exercise the EXACT shell block from the prepared workflow with benign gate
// stubs. This verifies selection/exit propagation, not hosted Actions behavior.
test('reusable workflow preserves old default, selects opt-in preflight and propagates status',{skip:process.platform==='win32'?'Bash workflow is Linux-hosted':false},()=>{
 const y=readFileSync(new URL('../.github/workflows/release-gate.yml',import.meta.url),'utf8');
 assert.match(y,/consumer_preflight:[\s\S]*?type: boolean\s+default: false/);
 const header='      - name: Collect, compare and enforce reviewed promises\n        shell: bash\n        run: |\n';
 const part=y.split(header)[1]?.split('\n      - name: Retain comparison')[0];assert.ok(part);
 const command=part.split('\n').map(line=>line.slice(10)).join('\n');
 const temp=mkdtempSync(join(tmpdir(),'atc workflow fixture '));try{
  mkdirSync(join(temp,'scripts'));for(const [script,exit] of [['atc-release-gate.mjs',0],['atc-consumer-gate.mjs',11]])writeFileSync(join(temp,'scripts',script),'console.log('+JSON.stringify(script)+');process.exitCode='+exit+';');
  for(const [mode,exit,script] of [['false',0,'atc-release-gate.mjs'],['true',11,'atc-consumer-gate.mjs'],['invalid',2,null]]){
   const r=spawnSync('bash',['-c',command],{cwd:temp,env:{PATH:process.env.PATH,RUNNER_TEMP:temp,GITHUB_STEP_SUMMARY:join(temp,'summary'),BASE_SHA:'x',HEAD_SHA:'y',POLICY_PATH:'sample',GATE_ROOT:temp,CONSUMER_PREFLIGHT:mode},encoding:'utf8'});
   assert.equal(r.status,exit,r.stderr);if(script)assert.match(r.stdout,new RegExp(script));else assert.equal(r.stdout,'');
  }
 }finally{rmSync(temp,{recursive:true,force:true});}
});
