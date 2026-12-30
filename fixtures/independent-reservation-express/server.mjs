// Independent synthetic reservation service. It intentionally promises that
// the same request identity never creates a second reservation. The explicit
// --seeded-duplicate mutation violates only that promise.
import express from 'express';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const app=express();
app.use(express.json({limit:'8kb'}));
const db=new DatabaseSync('reservations.sqlite');
db.exec('CREATE TABLE IF NOT EXISTS reservations(id TEXT PRIMARY KEY, request_id TEXT NOT NULL)');
app.get('/health',(_req,res)=>res.json({ok:true}));
app.post('/reservations',(req,res)=>{
  const key=req.body.request_id;
  if(typeof key!=='string'||!key.trim()||key.length>128)return res.status(400).json({error:'Request identity required'});
  let row=process.argv.includes('--seeded-duplicate')?null:db.prepare('SELECT id FROM reservations WHERE request_id=?').get(key);
  if(!row){row={id:randomUUID()};db.prepare('INSERT INTO reservations VALUES (?,?)').run(row.id,key);}
  return res.status(200).json({id:row.id,request_id:key,message:'Reservation confirmed. Retrying the same request will not create another reservation.'});
});
const server=app.listen(0,'127.0.0.1',()=>{
  console.log(JSON.stringify({ready:true,port:server.address().port}));
});
process.on('SIGTERM',()=>server.close(()=>{db.close();process.exit(0);}));
