import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {evaluateObligation} from '../src/platform/obligations.ts';
const source=fileURLToPath(new URL('../fixtures/ordered-webhooks/target.mjs',import.meta.url)),h=x=>createHash('sha256').update(x).digest('hex');
export function orderedEvents(variant){
 assert.ok(['healthy','seeded-defect','insufficient'].includes(variant));
 const runId=randomUUID(),key='evt-'+randomUUID(),dir=mkdtempSync(join(tmpdir(),'atc-ordered-')),mode=variant==='healthy'?'reviewed':'seed-stale-reapply',sourceFile=h(readFileSync(source)),sourceRevisionDigest=h(sourceFile+'|'+mode);
 const launches=[],reads=[];let out;
 try{
  // Distinct event versions, reverse arrival. Separate OS processes ensure the second
  // consumer has no in-memory high-water state left over from the first.
  for(const seq of [2,1]){
   assert.equal(h(readFileSync(source)),sourceFile);
   const p=spawnSync(process.execPath,[source,String(seq),key,mode],{cwd:dir,timeout:3000,encoding:'utf8',env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT??''}});assert.equal(p.status,0,p.stderr);
   launches.push({pid:p.pid,seq,exit:p.status});
   const db=new DatabaseSync(join(dir,'events.sqlite'),{readOnly:true});try{
    const arrivals=db.prepare('SELECT seq FROM deliveries WHERE aggregate_id=? ORDER BY rowid').all(key).map(x=>x.seq);
    assert.deepEqual(arrivals,seq===2?[2]:[2,1]);
    assert.equal(db.prepare('SELECT seq FROM cursor WHERE aggregate_id=?').get(key).seq,2);
    reads.push({stage:'after-'+seq,arrivals,durableHighWater:2});
   }finally{db.close();}
  }
  assert.notEqual(launches[0].pid,launches[1].pid);
  const operation='publish aggregate confirmation',effect='confirmation notice';const evidence=[];
  if(variant!=='insufficient'){
   const db=new DatabaseSync(join(dir,'events.sqlite'),{readOnly:true});
   try{const rows=db.prepare('SELECT id,source_version AS version FROM notices WHERE aggregate_id=? ORDER BY rowid').all(key);const payload={collectorId:'ordered_event_readonly',correlationKey:key,operation,table:'notices',rows};
    const rawPayload=JSON.stringify(payload);evidence.push({id:randomUUID(),scope:runId,runId,sourceRevisionDigest,collector:'sqlite',authority:'primary-record',completeness:'full',effectId:effect,payload,rawPayload,payloadDigest:h(rawPayload),recordedAt:new Date().toISOString(),withdrawn:false});
   }finally{db.close();}
  }
  const verdict=evaluateObligation(JSON.stringify({effect,expectation:'count_exactly_one'}),evidence,{effectId:effect,operation,correlationKey:key,correlationScope:runId,expectedRevisionDigest:sourceRevisionDigest,actualRevisionDigest:sourceRevisionDigest}).verdict;
  assert.equal(verdict,variant==='healthy'?'supported':variant==='seeded-defect'?'contradicted':'unresolved');
  out={version:1,runId,sourceFile,sourceRevisionDigest,mode,variant,key,launches,reads,evidence,verdict};
 }finally{rmSync(dir,{recursive:true,force:true});assert.ok(!existsSync(dir));}
 return {...out,cleanup:'fresh store removed; both workers exited'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const cases=['healthy','seeded-defect','insufficient'].map(orderedEvents);assert.ok(process.argv[2],'Pass a fresh output file');
 writeFileSync(process.argv[2],JSON.stringify({cases},null,2)+'\n',{flag:'wx'});console.log(cases.map(x=>[x.variant,x.verdict,x.reads.at(-1).arrivals]));
}
