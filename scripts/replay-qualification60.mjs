#!/usr/bin/env node
// Recompute identical frozen observed inputs in a different checkout, not a second execution of the targets.
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
const [checkout,out,...parts]=process.argv.slice(2);
if(!checkout||!out||!parts.length||existsSync(out))throw Error('Usage: node scripts/replay-qualification60.mjs CHECKOUT NEW_REPORT RUN_DIR [RUN_DIR...]');
const cwd=resolve(checkout),git=spawnSync('git',['-C',cwd,'rev-parse','HEAD'],{encoding:'utf8'});if(git.status!==0)throw Error('Not a checkout');
const rows=[];for(const part of parts){
 for(const d of readdirSync(part,{withFileTypes:true}).filter(e=>e.isDirectory())){
  const caseDir=join(part,d.name),source=join(caseDir,'input.json'),previous=JSON.parse(readFileSync(join(caseDir,'receipt.json'))),begin=performance.now();
  const r=spawnSync(process.execPath,[join(cwd,'scripts/atc-cli.ts'),'compare',resolve(source),'--trusted-readback'],{encoding:'utf8',timeout:10000,maxBuffer:1024*1024});
  const record={id:d.name,exit:r.status,elapsedMs:performance.now()-begin};
  if([0,10,11].includes(r.status)){
   const next=JSON.parse(r.stdout),prior=previous.payload.evaluation.result;
   Object.assign(record,{verdict:next.payload.evaluation.result.candidate.status,historical:prior.candidate.status,receiptMatches:next.digest===previous.digest});
  }else record.error=r.stderr;
  rows.push(record);
 }
}
const summary={revision:git.stdout.trim(),node:process.version,cases:rows.length,receiptMatches:rows.filter(r=>r.receiptMatches).length,statusChanges:rows.filter(r=>r.verdict!==r.historical).length,errors:rows.filter(r=>r.error).length,rows};
writeFileSync(out,JSON.stringify(summary,null,2));console.log(JSON.stringify({...summary,rows:undefined}));if(summary.errors||summary.statusChanges)process.exitCode=1;
