import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { scopedRead, verifyScript } from '../scripts/independent-sqlite.mjs';

test('runner-owned readback binds scoped rows to independent database and fixed identity', t=>{
  const root=mkdtempSync(join(tmpdir(),'collector-regression-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const script=join(root,'driver.mjs');writeFileSync(script,'console.log("synthetic");');
  const config={kind:'sqlite-readback-v1',file:'state.db',table:'records',idColumn:'id',correlationColumn:'request_id',correlationKey:'intent-A',operation:'checkout',scriptSha256:createHash('sha256').update('console.log("synthetic");').digest('hex'),fresh:true,fixedScope:{column:'customer',value:'customer-A'}};
  assert.equal(verifyScript(config,['node',script]),true);
  assert.deepEqual(scopedRead(config,root,true),[]);
  assert.throws(()=>scopedRead(config,root),/missing/);
  const db=new DatabaseSync(join(root,'state.db'));
  db.exec('CREATE TABLE records(id TEXT,request_id TEXT,customer TEXT); INSERT INTO records VALUES ("unrelated","intent-A","customer-B"),("old","old-intent","customer-A"),("one","intent-A","customer-A"),("two","intent-A","customer-A")'.replaceAll('"',"'"));
  db.close();
  assert.deepEqual(scopedRead(config,root),[{id:'one'},{id:'two'}]);
  assert.throws(()=>scopedRead({...config,file:'../outside.db'},root),/escaped/);
  assert.throws(()=>scopedRead({...config,table:'records; DROP TABLE records'},root),/identifier/);
  writeFileSync(script,'changed');assert.equal(verifyScript(config,['node',script]),false);
});

test('durable collector refuses synthesized SQL views and excludes case-insensitive foreign keys', t=>{
  const dir=mkdtempSync(join(tmpdir(),'collector-table-scope-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db=new DatabaseSync(join(dir,'probe.db'));
  db.exec("CREATE TABLE records(id TEXT,request_id TEXT COLLATE NOCASE,customer TEXT COLLATE NOCASE); INSERT INTO records VALUES ('one','intent-A','customer-A'),('foreign-key','INTENT-A','customer-A'),('foreign-owner','intent-A','CUSTOMER-A'); CREATE VIEW phantom AS SELECT 'fake' AS id,'intent-A' AS request_id,'customer-A' AS customer;");
  db.close();
  const config={kind:'sqlite-readback-v1',file:'probe.db',table:'records',idColumn:'id',correlationColumn:'request_id',correlationKey:'intent-A',operation:'checkout',fixedScope:{column:'customer',value:'customer-A'}};
  assert.throws(()=>scopedRead({...config,table:'phantom'},dir),/ordinary durable table/);
  assert.deepEqual(scopedRead(config,dir),[{id:'one'}]);
});
