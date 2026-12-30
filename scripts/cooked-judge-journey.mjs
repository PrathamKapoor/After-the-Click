// Offline capture command. No user-supplied URLs, no hosted execution or real money.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {openCooked} from './cooked-generic-fixture.mjs';
import {evaluateObligation} from '../src/platform/obligations.ts';
const hash=v=>createHash('sha256').update(v).digest('hex');
const revision='9016008fe72f8beda0ceb06d33056025e92b8fb4';
const labels={A:'Authentic pickup',B:'Seeded retry regression',C:'Final readback withheld',D:'Isolated repair'};
const expected={A:'supported',B:'contradicted',C:'unresolved',D:'supported'};

function readStore(dbPath,owner,phase){
 const db=new DatabaseSync(dbPath,{readOnly:true});
 try {
  const {type}=db.prepare("SELECT type FROM sqlite_schema WHERE name='state'").get();assert.equal(type,'table');
  const body=db.prepare('SELECT payload FROM state WHERE key=?').get('pickup:v1').payload;
  return {phase,statePayloadDigest:hash(body),records:JSON.parse(body).orders.filter(row=>row.owner===owner)
   .map(x=>({id:x.id,totalRupees:x.total/100,status:x.status})).sort((a,b)=>a.id.localeCompare(b.id))};
 }finally{db.close();}
}
// Independently persisted simulated charge ledger. One immutable debit per observed
// pickup ticket; it is downstream of Cooked and is not an external payment processor.
function settle(file,records,runId,correlation){
 const db=new DatabaseSync(file);try{
  db.exec('CREATE TABLE IF NOT EXISTS synthetic_debits(id TEXT PRIMARY KEY, run TEXT NOT NULL, owner TEXT NOT NULL, ticket TEXT NOT NULL UNIQUE, amount_paise INTEGER NOT NULL CHECK(amount_paise>0))');
  const add=db.prepare('INSERT INTO synthetic_debits VALUES(?,?,?,?,?) ON CONFLICT(ticket) DO NOTHING');
  db.exec('BEGIN IMMEDIATE');for(const r of records){assert.ok(Number.isSafeInteger(r.totalRupees*100)&&r.totalRupees>0);add.run(randomUUID(),runId,correlation,r.id,Math.round(r.totalRupees*100));}db.exec('COMMIT');
 }finally{db.close();}
 const ro=new DatabaseSync(file,{readOnly:true});try{
  const rows=ro.prepare('SELECT id,ticket AS ticketId,amount_paise/100.0 AS amountRupees FROM synthetic_debits WHERE run=? AND owner=? ORDER BY ticket').all(runId,correlation);
  return {simulated:true,unit:'INR',collector:'read-only SQLite:synthetic_debits',rows,totalRupees:rows.reduce((x,r)=>x+r.amountRupees,0)};
 }finally{ro.close();}
}

async function capture(prepared,id){
 const started=performance.now(), runId=randomUUID(),device=randomUUID(),owner=hash(device);
 const withholding=id==='C', seeded=id!=='A';
 const tmp=await mkdtemp(join(tmpdir(),'atc-cooked-receipt-'));
 let target,proxy;
 try{
  target=await openCooked(prepared,{mutant:seeded,repairSeeded:id==='D'});
  const {catalogue,quote,times}=await import(pathToFileURL(join(target.app,'src/lib/pickup.ts')).href);
  const lines=[['deluxe',1],['paneer',4],['sandwich',3]].map(([item,count])=>{const d=catalogue.find(x=>x.id===item);return {item,count,prep:d.choices[0],option:d.options[0]??'',note:''};});
  assert.equal(quote(lines,'').total,69900);
  const headers={'content-type':'application/json',cookie:'pickup-device='+device};
  const before=readStore(target.dbPath,owner,'pre-request');assert.equal(before.records.length,0);
  const snapshot=await (await fetch(target.baseUrl+'/api/pickup',{headers})).json();
  const slot=times(snapshot.now,0,lines,snapshot.loads).at(-2);assert.ok(slot);
  const body=JSON.stringify({request:device,action:{kind:'book',name:'Synthetic campus order',canteen:0,slot,lines,benefit:'',payment:'UPI'}});
  let n=0,postCommitBoundary=false,serverError=null;const observations=[];
  proxy=createServer(async(req,res)=>{try{
   if(req.url!=='/book'||req.method!=='POST'){res.writeHead(404);res.end();return;}
   const chunks=[];for await(const c of req)chunks.push(c);
   const requestBody=Buffer.concat(chunks);assert.equal(requestBody.toString(),body);
   const upstream=await fetch(target.baseUrl+'/api/pickup',{method:'POST',headers,body:requestBody,signal:AbortSignal.timeout(15000)});
   const answer=await upstream.text();assert.equal(upstream.status,200,answer.slice(0,240));
   n+=1;
   if(n===1){
    const boundary=readStore(target.dbPath,owner,'first-commit-before-client-reply');assert.equal(boundary.records.length,1);
    observations.push({phase:'first-commit-before-client-reply',scope:owner,recordDigest:hash(JSON.stringify(boundary)),count:1});
    postCommitBoundary=true;res.destroy();return;
   }
   res.writeHead(upstream.status,{'content-type':'application/json'});res.end(answer);
  }catch(e){serverError=e;res.destroy();}});
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  const url='http://127.0.0.1:'+proxy.address().port+'/book';
  const post=()=>fetch(url,{method:'POST',body,signal:AbortSignal.timeout(18000)});
  await assert.rejects(post);if(serverError)throw serverError;assert.equal(postCommitBoundary,true);
  const reply=await post().catch(error=>{throw serverError??error;});if(serverError)throw serverError;assert.equal(reply.status,200);
  await reply.arrayBuffer();assert.equal(n,2);
  // Withheld control never runs a terminal SQL read or sim ledger settlement.
  const terminal=withholding?null:readStore(target.dbPath,owner,'after-retry');
  const revisionDigest=target.storeSha256, scope=runId,effect='scoped_pickup_ticket',operation='same-key pickup retry';
  const evidence=terminal?[(()=>{const payload={collectorId:'cooked_scoped_sqlite',correlationKey:owner,operation,table:'state',rows:terminal.records.map(r=>({id:r.id}))}; const rawPayload=JSON.stringify(payload);return {id:randomUUID(),collector:'sqlite',authority:'primary-record',completeness:'full',scope,runId,sourceRevisionDigest:revisionDigest,effectId:effect,payload,rawPayload,payloadDigest:hash(rawPayload),withdrawn:false,recordedAt:new Date().toISOString()};})()]:[];
  const evalResult=evaluateObligation(JSON.stringify({effect,expectation:'count_at_most_one'}),evidence,{operation,effectId:effect,correlationKey:owner,correlationScope:scope,expectedRevisionDigest:revisionDigest,actualRevisionDigest:revisionDigest});
  assert.equal(evalResult.verdict,expected[id],JSON.stringify(evalResult));
  const records=terminal?.records??[],ledger=terminal?settle(join(tmp,'simulation.sqlite'),records,runId,owner):null;
  if(terminal){assert.equal(records.length,id==='B'?2:1);assert.ok(records.every(x=>x.totalRupees===699)); assert.equal(ledger.totalRupees,699*records.length);}
  const attempts=[{phase:'initial',visible:'response-lost',requestDigest:hash(body)},{phase:'retry',visible:'success',status:200,requestDigest:hash(body)}];
  const receipt={id,label:labels[id],runId,correlation:owner,sourceDigest:revisionDigest,sourceInventory:target.sourceInventory,
   sourceRevision:revision,variant:id==='A'?'original':id==='D'?'seed-applied-then-repaired':'intentional-seed',
   verdict:evalResult.verdict,before:terminal?before.records.length:null,after:terminal?records.length:null,attempts,records,ledger,
   reason:withholding?'Final readback intentionally withheld; HTTP success does not prove a ticket count.':id==='B'?'Two durable pickup tickets followed one order request.':'One durable pickup ticket after both attempts.',
   evidence,observations,terminalRead:terminal?{statePayloadDigest:terminal.statePayloadDigest,collector:'read-only SQLite:state/pickup:v1.orders by owner'}:null,
   repair:target.repair,elapsedMs:Math.round(performance.now()-started)};
  if(id==='D'){
   // Unaffected control: a second synthetic owner submits once, read independently,
   // then ensure original owner's count stayed unchanged.
   const second=randomUUID(),other=hash(second);const pre=readStore(target.dbPath,other,'control-before');
   assert.equal(pre.records.length,0);
   const otherSnapshot=await(await fetch(target.baseUrl+'/api/pickup',{headers:{cookie:'pickup-device='+second}})).json();
   const nextSlot=times(otherSnapshot.now,0,lines,otherSnapshot.loads).at(-1);assert.ok(nextSlot);
   const controlBody=JSON.parse(body);controlBody.request=second;controlBody.action.slot=nextSlot;
   const reply=await fetch(target.baseUrl+'/api/pickup',{method:'POST',headers:{...headers,cookie:'pickup-device='+second},body:JSON.stringify(controlBody)});
   assert.equal(reply.status,200);const control=readStore(target.dbPath,other,'control-after'),original=readStore(target.dbPath,owner,'after-other-owner');
   assert.equal(control.records.length,1);assert.deepEqual(original.records,records);
   receipt.unaffectedControl={correlation:other,before:0,after:1,id:control.records[0].id,originalIdsUnchanged:true,stateDigest:control.statePayloadDigest};
  }
  return {...receipt,receiptDigest:hash(JSON.stringify(receipt))};
 }finally{if(proxy){proxy.closeAllConnections();await new Promise(r=>proxy.close(r));}await target?.cleanup();await rm(tmp,{recursive:true,force:true});}
}
export async function captureJourney(prepared,{signal,onCase=()=>{}}={}){
 const started=performance.now(),cases=[];
 for(const id of Object.keys(labels)){signal?.throwIfAborted();const row=await capture(prepared,id);cases.push(row);await onCase(row);signal?.throwIfAborted();process.stderr.write(id+': '+row.verdict+' ('+row.elapsedMs+'ms)\n');}
 assert.equal(cases[1].sourceDigest,cases[2].sourceDigest);assert.equal(cases[1].sourceDigest,cases[3].repair.before);
 assert.equal(cases[0].sourceDigest,cases[3].sourceDigest);assert.equal(cases[3].repair.after,cases[3].sourceDigest);
 return {schema:'atc.cooked-journey.v1',mode:'recorded-local',synthetic:true,sourceRevision:revision,runId:randomUUID(),createdAt:new Date().toISOString(),
  description:'Four isolated real Cooked sessions. Deliberately seeded B/C; D reverses that isolated seed. Cooked stores pickup orders as tickets. Separate local simulated charge ledger; no real payments.',cases,elapsedMs:Math.round(performance.now()-started)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [prepared,out,anchor]=process.argv.slice(2);assert.ok(prepared&&out,'Usage: node scripts/cooked-judge-journey.mjs PREPARED_SNAPSHOT NEW_OUTPUT_JSON [NEW_ANCHOR_TS]');
 const contents=JSON.stringify(await captureJourney(prepared),null,2)+'\n';await writeFile(out,contents,{flag:'wx'});
 if(anchor)await writeFile(anchor,"// SHA-256 of the exact recorded local Cooked journey bytes.\nexport const cookedJourneySha256 = '"+hash(contents)+"';\n",{flag:'wx'});
 console.log(JSON.stringify({outputDigest:hash(contents),cases:4}));
}
