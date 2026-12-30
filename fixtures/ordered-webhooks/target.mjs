// Synthetic event projection. Process one delivery on each invocation; a restarted
// consumer must retain its aggregate high-water mark. No network or real shipping.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const [sequence,aggregate,mode]=process.argv.slice(2);
if(!['1','2'].includes(sequence)||!/^evt-[0-9a-f-]{36}$/.test(aggregate)||!['reviewed','seed-stale-reapply'].includes(mode))throw Error('Invalid synthetic delivery');
const db=new DatabaseSync('events.sqlite');
try{
 db.exec('CREATE TABLE IF NOT EXISTS deliveries(seq INTEGER NOT NULL, aggregate_id TEXT NOT NULL); CREATE TABLE IF NOT EXISTS cursor(aggregate_id TEXT PRIMARY KEY, seq INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY, aggregate_id TEXT NOT NULL, source_version INTEGER NOT NULL)');
 db.exec('BEGIN IMMEDIATE');
 const version=Number(sequence),previous=db.prepare('SELECT seq FROM cursor WHERE aggregate_id=?').get(aggregate)?.seq??0;
 db.prepare('INSERT INTO deliveries VALUES(?,?)').run(version,aggregate);
 if(version>previous||mode==='seed-stale-reapply'){
  db.prepare('INSERT INTO notices VALUES(?,?,?)').run(randomUUID(),aggregate,version);
  db.prepare('INSERT INTO cursor VALUES(?,?) ON CONFLICT(aggregate_id) DO UPDATE SET seq=max(cursor.seq,excluded.seq)').run(aggregate,version);
 }
 db.exec('COMMIT');
}finally{db.close();}
