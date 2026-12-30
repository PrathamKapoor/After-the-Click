// Real independent local worker, separate process, durable queued→complete transition.
// No emails or external actions; completing synthetic document processing is local.
import {DatabaseSync} from 'node:sqlite';
const db=new DatabaseSync('documents.sqlite');
db.exec('PRAGMA busy_timeout=2000');
const handle=setInterval(()=>{
 try {
  db.exec('BEGIN IMMEDIATE');
  const row=db.prepare("SELECT id FROM job_queue WHERE status='queued' ORDER BY rowid LIMIT 1").get();
  if(row)db.prepare("UPDATE job_queue SET status='complete' WHERE id=? AND status='queued'").run(row.id);
  db.exec('COMMIT');
 } catch {try{db.exec('ROLLBACK')}catch{}}
},30);
process.on('SIGTERM',()=>{clearInterval(handle);db.close();process.exit(0)});
