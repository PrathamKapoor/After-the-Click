import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {scopedRead} from '../scripts/independent-sqlite.mjs';
test('approved SQLite implicit rowid supplies exact distinct identities without exposing row content',t=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-rowid-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const db=new DatabaseSync(join(dir,'probe.db'));
 db.exec("CREATE TABLE evidence(owner TEXT,field TEXT,receipt TEXT); INSERT INTO evidence(rowid,owner,field,receipt) VALUES(9007199254740993,'synthetic','practice','same'),(9007199254740995,'synthetic','practice','same'),(9,'other','practice','same'),(10,'synthetic','other','same');");
 db.close();
 const config={kind:'sqlite-readback-v1',file:'probe.db',table:'evidence',idColumn:'rowid',correlationColumn:'owner',correlationKey:'synthetic',operation:'INSERT',fixedScope:{column:'field',value:'practice'}};
 assert.deepEqual(scopedRead(config,dir),[{id:'9007199254740993'},{id:'9007199254740995'}]);
});
test('shadowed rowid, WITHOUT ROWID and view fail closed',t=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-rowid-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const db=new DatabaseSync(join(dir,'probe.db'));
 db.exec("CREATE TABLE shadow(rowid TEXT,owner TEXT); INSERT INTO shadow VALUES('forged','synthetic'); CREATE TABLE noid(id TEXT PRIMARY KEY,owner TEXT) WITHOUT ROWID; INSERT INTO noid VALUES('1','synthetic'); CREATE VIEW virtual AS SELECT * FROM shadow;");
 db.close();
 const config={kind:'sqlite-readback-v1',file:'probe.db',idColumn:'rowid',correlationColumn:'owner',correlationKey:'synthetic',operation:'INSERT'};
 for(const table of ['shadow','noid','virtual']) assert.throws(()=>scopedRead({...config,table},dir),/implicit SQLite rowid unavailable or shadowed/);
});
