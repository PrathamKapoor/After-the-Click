// Independent synthetic document intake. One submission and one job per
// reviewed request+owner. Visible response reports only the submission receipt.
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const app=express();
app.use(express.json({limit:'8kb'}));
const db=new DatabaseSync('documents.sqlite');
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000');
db.exec('CREATE TABLE submissions(id TEXT PRIMARY KEY, request_id TEXT NOT NULL, owner TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(request_id,owner)); CREATE TABLE job_queue(id TEXT PRIMARY KEY, request_id TEXT NOT NULL, owner TEXT NOT NULL, submission_id TEXT NOT NULL, status TEXT NOT NULL);');
if(process.argv.includes('--conflicting-projection')){
 db.exec("CREATE TABLE job_projection(id TEXT PRIMARY KEY, request_id TEXT NOT NULL, owner TEXT NOT NULL); CREATE TRIGGER project_job AFTER INSERT ON job_queue BEGIN INSERT INTO job_projection VALUES('projection-' || NEW.id,NEW.request_id,NEW.owner); END;");
}
const worker=spawn(process.execPath,[fileURLToPath(new URL('./worker.mjs',import.meta.url))],{cwd:process.cwd(),stdio:['ignore','ignore','pipe']});
worker.stderr.on('data',c=>process.stderr.write(c));
app.get('/health',(_req,res)=>res.json({ok:true}));
app.post('/documents/submit',(req,res)=>{
 const {request_id,owner,payload}=req.body??{};
 if([request_id,owner,payload].some(x=>typeof x!=='string'||!x.trim()||x.length>128))return res.status(400).json({error:'Invalid document'});
 let submission;
 try{
  db.exec('BEGIN IMMEDIATE');
  submission=db.prepare('SELECT id,payload FROM submissions WHERE request_id=? AND owner=?').get(request_id,owner);
  if(submission&&submission.payload!==payload){db.exec('ROLLBACK');return res.status(409).json({error:'Request identity is already used'});}
  const first=!submission;
  if(first){submission={id:randomUUID(),payload};db.prepare('INSERT INTO submissions VALUES (?,?,?,?)').run(submission.id,request_id,owner,payload);}
  if(first||process.argv.includes('--seeded-duplicate'))db.prepare('INSERT INTO job_queue VALUES (?,?,?,?,?)').run(randomUUID(),request_id,owner,submission.id,'queued');
  db.exec('COMMIT');
 }catch(e){try{db.exec('ROLLBACK')}catch{};return res.status(503).json({error:'Please try again.'});}
 return res.status(202).json({submission_id:submission.id,request_id,message:'Document received. Repeating the same request will not schedule another job.'});
});
const server=app.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({ready:true,port:server.address().port})));
process.on('SIGTERM',()=>{worker.kill('SIGTERM');server.close(()=>{db.close();process.exit(0);});});
