import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
test('independent async document queue: sealed physical counts and generic verdicts despite identical visible receipts',{timeout:90000},t=>{
 const fixture=join(root,'fixtures/independent-async-documents');
 if(!existsSync(join(fixture,'node_modules/express/package.json'))){t.skip('Install pinned fixture dependencies: npm --prefix fixtures/independent-async-documents ci --ignore-scripts --no-audit --no-fund');return;}
 const raw=readFileSync(join(fixture,'expected.json'));
 assert.equal(createHash('sha256').update(raw).digest('hex'),readFileSync(join(fixture,'oracle.sha256'),'utf8').trim());
 const expected=JSON.parse(raw),dir=mkdtempSync(join(tmpdir(),'atc-async-test-')),out=join(dir,'report.json');
 try{
  const r=spawnSync(process.execPath,['scripts/validate-async-documents.mjs',out],{cwd:root,encoding:'utf8',timeout:85000,maxBuffer:4*1024*1024});
  assert.equal(r.status,0,r.stderr);
  const {results}=JSON.parse(readFileSync(out,'utf8'));
  assert.equal(results.length,5);
  for(const row of results){
   const e=expected[row.id];assert.ok(e);
   assert.equal(row.verdict,e.verdict,row.id+': '+row.conclusion);
   assert.equal(row.baseline.sqlCount,e.jobs,row.id);
   assert.equal(row.baseline.httpIdentityEqual,true,row.id);
   assert.ok(row.physicalRows.length,row.id+' lacks real generic target run');
   for(const actual of row.physicalRows){assert.equal(actual.rows.length,e.jobs);assert.ok(actual.rows.every(x=>x.status==='complete'));}
  }
  const conflict=results.find(r=>r.id==='async-205');
  assert.match(conflict.conclusion,/conflict/i);
  for(const x of conflict.physicalRows){assert.equal(x.projection.length,1);assert.notEqual(x.rows[0].id,x.projection[0].id);}
  const unrelated=results.find(r=>r.id==='async-203');assert.equal(unrelated.baseline.unrelatedCount,2);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
