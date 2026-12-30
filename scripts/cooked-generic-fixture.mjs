// Target preparation and independent SQL oracle. Never imports ATC evaluator.
import {createHash} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, cp, readFile, writeFile, rm, stat} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
import {cookedSourcePaths,verifyCookedSource} from './cooked-integrity.mjs';
import {verifyCookedInstallation} from './cooked-installation.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
export async function openCooked(prepared,{mutant=false,repairSeeded=false,nodeExecutable=process.execPath}={}) {
 prepared=resolve(prepared);
 const started=performance.now(),sourceInventory=verifyCookedSource(prepared),deps=verifyCookedInstallation(prepared,sourceInventory);
 const root=await mkdtemp(join(tmpdir(),'atc48-cooked-'));
 const app=join(root,'app'),data=join(root,'data');
 let child,logs='';
 const cleanup=async()=>{
  if(child&&child.exitCode===null&&child.signalCode===null){const e=once(child,'exit');child.kill('SIGTERM');await e;}
  await rm(root,{recursive:true,force:true});
 };
 try{
  await mkdir(app); await mkdir(data);
  for(const path of cookedSourcePaths()){const dest=join(app,path);await mkdir(dirname(dest),{recursive:true});await cp(join(prepared,path),dest);}
  // Copy dependencies efficiently into isolated application directory. On Linux
  // hardlink immutable installation files to avoid duplicate 700MB trees; never mutate
  // dependency files; verify original and copied inventory before/after execution.
  if(process.platform==='linux'&&(await stat(prepared)).dev===(await stat(app)).dev)execFileSync('cp',['-al',join(prepared,'node_modules'),join(app,'node_modules')]);
  else await cp(join(prepared,'node_modules'),join(app,'node_modules'),{recursive:true});
  await cp(join(prepared,'.cooked-installation.json'),join(app,'.cooked-installation.json'));
  if(verifyCookedSource(app)!==sourceInventory||verifyCookedInstallation(app,sourceInventory)!==deps)throw Error('Copied source or dependency inventory differs');
  const store=join(app,'src/lib/pickup-store.ts');
  let repair=null;
  if(repairSeeded&&!mutant)throw Error('Repair requires the seeded candidate');
  if(mutant){const before=await readFile(store,'utf8');const after=before.replace('if (!store.requests[key]) {','if (!store.requests[key] || action.kind === "book") {');if(before===after)throw Error('Mutant anchor missing');await writeFile(store,after);
   if(repairSeeded){const seeded=await readFile(store,'utf8');
    if(seeded!==after)throw Error('Seeded repair input differs');
    const repaired=seeded.replace('if (!store.requests[key] || action.kind === "book") {','if (!store.requests[key]) {');
    if(repaired!==before)throw Error('Repair must restore exactly the original source bytes');
    await writeFile(store,repaired);repair={before:sha(seeded),after:sha(await readFile(store))};
   }
  }
  const storeSha256=sha(await readFile(store));
  const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  const baseUrl='http://127.0.0.1:'+port;
  const preload=resolve('scripts/cooked-clock.cjs');
  child=spawn(nodeExecutable,[join(app,'node_modules','next','dist','bin','next'),'dev',app,'-H','127.0.0.1','-p',String(port)],{cwd:app,env:{PATH:process.env.PATH,CAMPUS_PARTY_DIR:data,NODE_ENV:'development',NEXT_TELEMETRY_DISABLED:'1',NODE_OPTIONS:'--require "'+preload+'"'},stdio:['ignore','pipe','pipe']});
  for(const stream of [child.stdout,child.stderr])stream.on('data',d=>{logs=(logs+d.toString()).slice(-15000)});
  let bootstrap;
  for(let i=0;i<12;i++){
   try{const r=await fetch(baseUrl+'/api/pickup',{signal:AbortSignal.timeout(10000)});if(r.ok){bootstrap=r.status;break;}}catch{}
   if(child.exitCode!==null)throw Error('Cooked exited: '+logs);await new Promise(r=>setTimeout(r,300));
  }
  if(!bootstrap)throw Error('Cooked bootstrap failed: '+logs);
  const dbPath=join(data,'store.sqlite');
  const state=()=>{const db=new DatabaseSync(dbPath,{readOnly:true});try{return JSON.parse(db.prepare('SELECT payload FROM state WHERE key=?').get('pickup:v1').payload);}finally{db.close();}};
  const inspect=device=>{const owner=sha(device),s=state(),orders=s.orders.filter(o=>o.owner===owner);return {owner,payloadDigest:sha(JSON.stringify(s)),requestRecorded:Object.hasOwn(s.requests,owner+':'+device),records:orders.map(o=>({id:o.id,status:o.status,passId:o.passId})),held:orders.filter(o=>!['Collected','Cancelled','Expired'].includes(o.status)).length,globalOrderCount:s.orders.length};};
  return {app,baseUrl,dbPath,sourceInventory,deps,storeSha256,repair,setupMs:performance.now()-started,inspect,state,logs:()=>logs,cleanup:async()=>{await cleanup();if(verifyCookedInstallation(prepared,sourceInventory)!==deps)throw Error('Original prepared dependencies changed');}};
 }catch(error){await cleanup();throw error;}
}
