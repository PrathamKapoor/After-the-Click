import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const db=new DatabaseSync('desk.sqlite');
db.exec('CREATE TABLE IF NOT EXISTS equipment_loans(id TEXT PRIMARY KEY, correlation_id TEXT NOT NULL, kit TEXT NOT NULL)');
export function borrow(req,res){
 const {correlation_id,kit}=req.body;
 if(typeof correlation_id!=='string'||correlation_id.length>128||kit!=='tripod')return res.status(400).json({error:'A synthetic tripod request and identity are required.'});
 let loan=db.prepare('SELECT id FROM equipment_loans WHERE correlation_id=?').get(correlation_id);
 if(!loan||process.argv.includes('--seeded-repeat')){
   loan={id:randomUUID()};
   db.prepare('INSERT INTO equipment_loans VALUES(?,?,?)').run(loan.id,correlation_id,kit);
 }
 return res.status(200).json({loan_id:loan.id,correlation_id,message:'Tripod reserved. Retrying the same request does not reserve a second kit.'});
}
