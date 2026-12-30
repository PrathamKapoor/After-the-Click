// Private opt-in live kiosk, NOT a deployment endpoint. This state machine can only
// execute the built-in verified Cooked capture. HTTP input cannot select executables,
// paths, ports, app revisions, mutations, SQL, correlations or arbitrary URLs.
import {createServer} from 'node:http';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync,lstatSync,existsSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';
import {verifyJourney} from './verify-cooked-journey-receipt.mjs';
import {captureJourney} from './cooked-judge-journey.mjs';
import {verifyCookedSource,verifyPreparedRoot} from './cooked-integrity.mjs';
import {verifyCookedInstallation} from './cooked-installation.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const client=readFileSync(new URL('../public/local-cooked-kiosk.html',import.meta.url),'utf8');
const idle={status:'idle',completedCases:[],report:null,reason:null,runId:null};
export async function openLocalKiosk({stateDirectory,capture,sourceBinding,now=Date.now,port=0,validateReport=(r)=>{const raw=JSON.stringify(r);return verifyJourney(raw,hash(raw));}}){
 if(!/^[0-9a-f]{64}$/.test(sourceBinding))throw Error('A verified private source binding is required');
 mkdirSync(stateDirectory,{recursive:true,mode:0o700});if(lstatSync(stateDirectory).isSymbolicLink())throw Error('Refuse linked state directory');
 const filename=join(stateDirectory,'cooked-live.sqlite');if(existsSync(filename)&&lstatSync(filename).isSymbolicLink())throw Error('Refuse linked database');
 const accepted=new Set(['cooked-live.sqlite','cooked-live.sqlite-wal','cooked-live.sqlite-shm','cooked-live.sqlite-journal','cooked-live-lease.sqlite','cooked-live-lease.sqlite-journal']);
 if(readdirSync(stateDirectory).some(x=>!accepted.has(x)||!lstatSync(join(stateDirectory,x)).isFile()))throw Error('Use an empty or prior dedicated Cooked kiosk directory');
 // OS-backed SQLite exclusive lock: a second server cannot mark the first
 // server's active run interrupted; abnormal process exit releases this lock.
 const lease=new DatabaseSync(join(stateDirectory,'cooked-live-lease.sqlite'));try{lease.exec('PRAGMA busy_timeout=10; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS held(id INTEGER)');}catch{lease.close();throw Error('A local kiosk already owns this state directory');}
 const db=new DatabaseSync(filename);db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS guests(token_hash TEXT PRIMARY KEY, payload TEXT NOT NULL, updated INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS receipt_config(binding TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS starts(token_hash TEXT NOT NULL, at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS guest_anchors(token_hash TEXT PRIMARY KEY REFERENCES guests(token_hash) ON DELETE CASCADE, digest TEXT NOT NULL); PRAGMA foreign_keys=ON');
 const storedBinding=db.prepare('SELECT binding FROM receipt_config').get()?.binding;
 if(storedBinding&&storedBinding!==sourceBinding){db.close();lease.close();throw Error('Retained kiosk belongs to a different source binding; use a fresh state directory');}
 db.prepare('INSERT OR IGNORE INTO receipt_config VALUES(?)').run(sourceBinding);
 const stamp=(k,p)=>hash(JSON.stringify([sourceBinding,k,p]));
 const invalid=()=>({...idle,status:'invalid',reason:'Saved session failed integrity verification. No current verdict; reset to start an isolated run.'});
 const get=k=>{const s=db.prepare('SELECT g.payload,g.updated,a.digest FROM guests g LEFT JOIN guest_anchors a ON a.token_hash=g.token_hash WHERE g.token_hash=?').get(k);
  if(!s)return null;if(stamp(k,s.payload)!==s.digest)return invalid();
  try{const data=JSON.parse(s.payload);if(data.status==='complete')validateReport(data.report);return {...data,updated:s.updated};}catch{return invalid();}
 };
 const put=(k,p)=>{const {updated,...data}=p;const payload=JSON.stringify(data);db.exec('BEGIN IMMEDIATE');
  try{db.prepare('INSERT INTO guests VALUES(?,?,?) ON CONFLICT(token_hash) DO UPDATE SET payload=excluded.payload,updated=excluded.updated').run(k,payload,now());
   db.prepare('INSERT INTO guest_anchors VALUES(?,?) ON CONFLICT(token_hash) DO UPDATE SET digest=excluded.digest').run(k,stamp(k,payload));db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
 };
 let closing=false,active=null,origin='',server;const queue=[];
 for(const r of db.prepare('SELECT token_hash,payload FROM guests').all()){
  const p=get(r.token_hash);if(['queued','running','stopping'].includes(p.status))put(r.token_hash,{...p,status:'interrupted',reason:'Process restarted. No automatic replay. Reset explicitly for a new isolated run.',report:null});
 }
 const reap=()=>{db.prepare('DELETE FROM starts WHERE at<=?').run(now()-600000);db.prepare('DELETE FROM guests WHERE updated < ? AND token_hash != ?').run(now()-60*60*1000,active?.key??'');};
 const interval=setInterval(reap,60_000);interval.unref();
 const settle=async()=>{
  if(active||closing||queue.length===0)return;
  const key=queue.shift(),cur=get(key);if(!cur||cur.status!=='queued'){queueMicrotask(settle);return;}
  const controller=new AbortController();const task={key,controller,promise:null};active=task;
  put(key,{...cur,status:'running'});
  task.promise=(async()=>{
   try{
    const report=await capture({signal:controller.signal,onCase:c=>{const p=get(key);if(!p||p.runId!==cur.runId)return;
     put(key,{...p,completedCases:[...p.completedCases,{id:c.id,runId:c.runId,verdict:c.verdict,after:c.after,ledger:c.ledger?{simulated:true,totalRupees:c.ledger.totalRupees}:null,receiptDigest:c.receiptDigest}]});}});
    const p=get(key);if(p.runId!==cur.runId)throw Error('Run changed unexpectedly');
    if(controller.signal.aborted)throw Error('Stopped');validateReport(report);
    put(key,{...p,status:'complete',report,reason:null});
   }catch{const p=get(key);if(p&&p.runId===cur.runId)put(key,{...p,status:controller.signal.aborted?'stopped':'failed',report:null,reason:controller.signal.aborted?'Stopped between captures. Earlier observations are historical; stopping is not rollback.':'Capture did not complete; no final verdict. Inspect the operator terminal and retry only after reset.'});}
   finally{active=null;queueMicrotask(settle);}
  })();
 };
 server=createServer((req,res)=>{
  const answer=(status,p,extra={})=>{res.writeHead(status,{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-type':'application/json',...extra});res.end(JSON.stringify(p));};
  try{
   if(closing||req.headers.host!==new URL(origin).host)return answer(403,{error:'Local kiosk host required'});
   if(req.url==='/'&&req.method==='GET'){
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff','referrer-policy':'no-referrer'});res.end(client);return;
   }
   if(req.url==='/health'&&req.method==='GET')return answer(200,{ok:true,mode:'private-loopback-synthetic',revision:sourceBinding});
   if(!['/api/current','/api/start','/api/reset'].includes(req.url))return answer(404,{error:'Unknown route'});
   const token=(req.headers.cookie??'').match(/(?:^|;\s*)atc_cooked_guest=([0-9a-f]{64})(?:;|$)/)?.[1];let key=token?hash(token):null;
   reap();let p=key?get(key):null;
   if(req.method==='GET'&&req.url==='/api/current')return answer(200,p??idle);
   if(req.method!=='POST'||req.url==='/api/current')return answer(405,{error:'Unsupported method'});
   if(req.headers.origin!==origin||req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0)return answer(403,{error:'Exact local origin and empty request required'});
   if(req.url==='/api/reset'){
    if(!p)return answer(200,idle);
    if(active?.key===key){active.controller.abort();const next={...p,status:'stopping',reason:'Stopping after current isolated capture; this is not rollback.'};put(key,next);return answer(202,next);}
    const i=queue.indexOf(key);if(i>=0)queue.splice(i,1);
    put(key,idle);return answer(200,idle);
   }
   if(p&&p.status!=='idle')return answer(['queued','running','stopping'].includes(p.status)?202:409,p);
   if(queue.length+(active?1:0)>=3)return answer(429,{error:'Three runs are already active or queued; try again later.'});
   let cookie={};
   if(!key||!p){
    if(db.prepare('SELECT COUNT(*) AS n FROM guests').get().n>=32)return answer(429,{error:'Local session limit reached; wait for expiry'});
    const secret=randomBytes(32).toString('hex');key=hash(secret);cookie={'set-cookie':'atc_cooked_guest='+secret+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600'};
   }
   if(db.prepare('SELECT count(*) AS n FROM starts WHERE at>?').get(now()-60000).n>=6||db.prepare('SELECT count(*) AS n FROM starts WHERE token_hash=? AND at>?').get(key,now()-600000).n>=3)return answer(429,{error:'Local run budget exhausted. Retry after the rate window.'});
   db.prepare('INSERT INTO starts VALUES(?,?)').run(key,now());
   const next={...idle,status:'queued',runId:randomUUID()};put(key,next);queue.push(key);answer(202,next,cookie);queueMicrotask(settle);
  }catch{if(!res.headersSent)answer(500,{error:'Local state unavailable'});else res.destroy();}
 });
 server.headersTimeout=5000;server.requestTimeout=8000;server.maxConnections=24;
 try{await new Promise((r,j)=>{server.once('error',j);server.listen(port,'127.0.0.1',r);});}catch(e){db.close();lease.close();clearInterval(interval);throw e;}
 origin='http://127.0.0.1:'+server.address().port;
 return {origin,close:async()=>{closing=true;clearInterval(interval);active?.controller.abort();for(const k of queue){const p=get(k);if(p)put(k,{...p,status:'interrupted',reason:'Server closed before dispatch. Reset for a new run.'});}queue.length=0;await active?.promise;server.closeAllConnections();await new Promise(r=>server.close(r));db.close();lease.close();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [preparedArg,stateArg,portArg]=process.argv.slice(2);if(!preparedArg||!stateArg||process.argv.length>5||portArg&&!/^\d{1,5}$/.test(portArg))throw Error('Usage: node scripts/serve-local-cooked.mjs PREPARED_SNAPSHOT DEDICATED_STATE_DIRECTORY [LOOPBACK_PORT]');
 const prepared=resolve(preparedArg);verifyPreparedRoot(prepared);const source=verifyCookedSource(prepared),deps=verifyCookedInstallation(prepared,source);
 const codeInputs=['./cooked-judge-journey.mjs','./cooked-generic-fixture.mjs','./verify-cooked-journey-receipt.mjs','../src/platform/obligations.ts'];
 const sourceBinding=hash(JSON.stringify([source,deps,...codeInputs.map(name=>[name,hash(readFileSync(new URL(name,import.meta.url)))])]));
 const app=await openLocalKiosk({stateDirectory:resolve(stateArg),sourceBinding,port:Number(portArg??0),capture:opts=>captureJourney(prepared,opts)});
 console.log('Private local Cooked investigation: '+app.origin);let closing=false;const stop=async()=>{if(!closing){closing=true;await app.close();}};process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
