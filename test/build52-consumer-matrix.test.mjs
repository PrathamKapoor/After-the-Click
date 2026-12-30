import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
test('local consumer gate runs A–F, abstains on conflict and refuses G/H before launch',{timeout:150000},()=>{
 const temp=mkdtempSync(join(tmpdir(),'atc-consumer-test-')),out=join(temp,'cases');
 try{
  const run=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/verify-consumer-matrix.mjs',import.meta.url)),out],{encoding:'utf8',timeout:140000});
  assert.equal(run.status,0,run.stderr);const m=JSON.parse(readFileSync(join(out,'matrix.json'),'utf8'));
  assert.deepEqual(m.results.map(x=>x.exit),[0,10,0,0,11,11,11,11]);
  assert.deepEqual(m.results.slice(-2).map(x=>x.targetLaunches),[0,0]);assert.equal(m.results.filter(x=>x.receiptDigest).length,6);
 }finally{rmSync(temp,{recursive:true,force:true});}
});
