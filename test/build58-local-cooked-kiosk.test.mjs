import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openLocalKiosk} from '../scripts/serve-local-cooked.mjs';
const key='a'.repeat(64),sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(server,path,cookie,opts={}){
 const r=await fetch(server.origin+path,{method:'POST',headers:{origin:server.origin,...(cookie?{cookie}:{}),...opts.headers},...(opts.body?{body:opts.body}:{})});return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
async function state(server,cookie){return (await fetch(server.origin+'/api/current',{headers:{cookie:cookie??''}})).json();}
test('scoped kiosk dedupes start, blocks cross-origin/body, isolates two guests and resumes only by explicit reset',async()=>{
 const root=mkdtempSync(join(tmpdir(),'atc-kiosk-test-'));let release;const wait=new Promise(r=>release=r);let count=0,server;
 try{
  server=await openLocalKiosk({stateDirectory:root,sourceBinding:key,validateReport:()=>true,capture:async({signal,onCase})=>{count++;await wait;signal.throwIfAborted();await onCase({id:'A',runId:'fixture-run',verdict:'supported',after:1,ledger:null,receiptDigest:'b'.repeat(64)});return {testOnly:true};}});
  await assert.rejects(openLocalKiosk({stateDirectory:root,sourceBinding:key,validateReport:()=>true,capture:()=>{throw Error('not allowed');}}),/already owns/);
  assert.equal((await post(server,'/api/start',null,{headers:{origin:'http://untrusted.invalid'}})).status,403);
  assert.equal((await post(server,'/api/start',null,{body:'choose my own path'})).status,403);
  const a=await post(server,'/api/start');assert.equal(a.status,202);await sleep(10);
  assert.equal((await post(server,'/api/start',a.cookie)).body.runId,a.body.runId);
  const b=await post(server,'/api/start');assert.notEqual(a.body.runId,b.body.runId);assert.equal((await state(server,b.cookie)).status,'queued');
  assert.equal((await state(server,null)).status,'idle');assert.equal((await post(server,'/api/reset',b.cookie)).status,200);
  assert.equal((await state(server,a.cookie)).status,'running');assert.equal((await post(server,'/api/reset',a.cookie)).status,202);release();await sleep(30);
  assert.equal((await state(server,a.cookie)).status,'stopped');assert.equal(count,1);assert.equal((await state(server,b.cookie)).status,'idle');await server.close();server=null;
  // A previous process died mid-run. Pending reads are retained but side effects
  // cannot be dispatched again just because the operator reopened the DB.
  const db=new DatabaseSync(join(root,'cooked-live.sqlite'));try{const h=createHash('sha256').update(a.cookie.split('=')[1]).digest('hex');const o=JSON.parse(db.prepare('SELECT payload FROM guests WHERE token_hash=?').get(h).payload);const raw=JSON.stringify({...o,status:'running'});db.prepare('UPDATE guests SET payload=? WHERE token_hash=?').run(raw,h);db.prepare('UPDATE guest_anchors SET digest=? WHERE token_hash=?').run(createHash('sha256').update(JSON.stringify([key,h,raw])).digest('hex'),h);}finally{db.close();}
  server=await openLocalKiosk({stateDirectory:root,sourceBinding:key,validateReport:()=>true,capture:async()=>{count++;return {};}});
  const interrupted=await state(server,a.cookie);assert.equal(interrupted.status,'interrupted');assert.equal(interrupted.report,null);assert.equal(count,1);assert.equal((await post(server,'/api/start',a.cookie)).status,409);
  await post(server,'/api/reset',a.cookie);await post(server,'/api/start',a.cookie);await sleep(25);assert.equal((await state(server,a.cookie)).status,'complete');assert.equal(count,2);
  const tamper=new DatabaseSync(join(root,'cooked-live.sqlite'));try{tamper.prepare("UPDATE guests SET payload=? WHERE token_hash=?").run('{"status":"complete","report":{"forged":true}}',createHash('sha256').update(a.cookie.split('=')[1]).digest('hex'));}finally{tamper.close();}
  assert.equal((await state(server,a.cookie)).status,'invalid');assert.equal((await state(server,a.cookie)).report,null);assert.equal((await state(server,b.cookie)).status,'idle');
 }finally{release();if(server)await server.close();rmSync(root,{recursive:true,force:true});}
});
test('local kiosk applies rolling budget across resets and refuses different runtime binding',async()=>{
 const root=mkdtempSync(join(tmpdir(),'atc-kiosk-rate-'));let t=100000000,server,calls=0;
 try{
  server=await openLocalKiosk({stateDirectory:root,sourceBinding:key,validateReport:()=>true,now:()=>t,capture:async()=>{calls++;return {testOnly:true};}});
  const first=await post(server,'/api/start');const token=first.cookie;
  for(let i=1;i<3;i++){await post(server,'/api/reset',token);assert.equal((await post(server,'/api/start',token)).status,202);}
  await post(server,'/api/reset',token);assert.equal((await post(server,'/api/start',token)).status,429);assert.equal(calls,3);t+=600001;
  assert.equal((await post(server,'/api/start',token)).status,202);assert.equal(calls,4);t+=3600001;assert.equal((await state(server,token)).status,'idle');
  await server.close();server=null;await assert.rejects(openLocalKiosk({stateDirectory:root,sourceBinding:'b'.repeat(64),capture:async()=>{}}),/different source binding/);
 }finally{if(server)await server.close();rmSync(root,{recursive:true,force:true});}
});
