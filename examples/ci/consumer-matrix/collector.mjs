// Independent, fixed ordinary-table projection reads. No candidate-provided SQL or verdict.
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const now=()=>process.hrtime.bigint().toString();
export async function collect({sourcePath,directory,coordinate,side,withhold}){
 if(coordinate.scenario!=='retry')throw Error('Unsupported fixture scenario');
 const owner='fictional-registrant',key='event-'+coordinate.repetition,database=join(directory,'fixture.sqlite');
 const payloadDigest=createHash('sha256').update(JSON.stringify([owner,key])).digest('hex');
 const run=(owner,key,num)=>spawnSync(process.execPath,[sourcePath,database,owner,key,String(num)],{cwd:directory,env:{PATH:process.env.PATH??'',SYSTEMROOT:process.env.SYSTEMROOT??'',TMPDIR:directory,TEMP:directory},encoding:'utf8',timeout:5000,maxBuffer:8192});
 const control=run('different-owner',key,2);
 const firstNs=now(),first=run(owner,key,1),retryNs=now(),retry=run(owner,key,2),completedNs=now();
 const observed={firstExit:first.status,retryExit:retry.status,controlExit:control.status,readback:'unavailable',witnesses:[]};
 let reads=null;
 if(first.status===75&&retry.status===0&&control.status===0&&!(withhold&&side==='candidate')){
  const db=new DatabaseSync(database,{readOnly:true});
  try{
   for(const table of ['primary_jobs','replica_jobs']){
    if(db.prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name=?").get(table)?.type!=='table')throw Error('Collector requires a physical table');
    const rows=db.prepare('SELECT id FROM '+table+' WHERE owner COLLATE BINARY=? AND request_key COLLATE BINARY=? ORDER BY id').all(owner,key).map(x=>String(x.id));
    const different=db.prepare('SELECT count(*) AS n FROM '+table+' WHERE owner COLLATE BINARY=? AND request_key COLLATE BINARY=?').get('different-owner',key).n;
    if(different!==1)throw Error('Other-owner control absent');
    observed.witnesses.push({table,rows,excludedOtherOwner:different,observedNs:now()});
   }
   const [a,b]=observed.witnesses;
   if(JSON.stringify(a.rows)!==JSON.stringify(b.rows))observed.readback='conflicting-independent-projections';
   else {observed.readback='agreed';reads=[{effect:'confirmation',count:a.rows.length,records:a.rows,complete:true,observedNs:b.observedNs}];}
  }finally{db.close();}
 }else if(withhold&&side==='candidate')observed.readback='withheld';
 const cutoffNs=(BigInt(now())+1000000n).toString();
 return {bindings:{logicalRequest:key,cutoffNs,payloadDigest,attempts:2},readback:reads?{completedNs,terminalAttempts:[1,2],intent:{owner,retryOwner:owner,requestKey:key,retryKey:key,payloadDigest,retryPayloadDigest:payloadDigest,firstNs,retryNs},reads}:null,observed};
}
