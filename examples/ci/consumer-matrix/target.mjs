// Explicitly synthetic owner-authorized fixture. No network or external dependencies.
import { DatabaseSync } from 'node:sqlite';
const [database,owner,key,attempt]=process.argv.slice(2);
const behavior='safe';
const db=new DatabaseSync(database);
try{
 db.exec('CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY,owner TEXT,request_key TEXT,UNIQUE(owner,request_key)); CREATE TABLE IF NOT EXISTS primary_jobs(id INTEGER PRIMARY KEY,owner TEXT,request_key TEXT);CREATE TABLE IF NOT EXISTS replica_jobs(id INTEGER PRIMARY KEY,owner TEXT,request_key TEXT)');
 db.exec('BEGIN');
 const saved=db.prepare('INSERT OR IGNORE INTO requests(owner,request_key) VALUES (?,?)').run(owner,key).changes===1;
 for(const table of ['primary_jobs','replica_jobs']){
  if(saved||behavior==='duplicate'||(behavior==='conflict'&&table==='replica_jobs'))db.prepare('INSERT INTO '+table+'(owner,request_key) VALUES (?,?)').run(owner,key);
 }
 db.exec('COMMIT');
}finally{db.close();}
if(attempt==='1')process.exitCode=75;else console.log('Processed');
