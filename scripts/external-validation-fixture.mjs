// Independently authored target lifecycle. This file does not import ATC implementation.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

const target = fileURLToPath(new URL('../fixtures/external-validation/checkout.py', import.meta.url));
export const cases = JSON.parse(await readFile(new URL('../fixtures/external-validation/cases.json', import.meta.url), 'utf8'));

export async function openFixture(testCase) {
  const dataDir = await mkdtemp(join(tmpdir(), 'atc-independent-checkout-'));
  const dbPath = join(dataDir, 'commerce.sqlite');
  const start = performance.now();
  const proc = spawn('python3', [target,'--db',dbPath,'--variant',testCase.variant], { stdio:['ignore','pipe','pipe'], env:{PATH:process.env.PATH} });
  const exits = once(proc,'exit');
  const lines = createInterface({input:proc.stdout});
  const cleanup = async () => { lines.close(); if (proc.exitCode===null && proc.signalCode===null) proc.kill('SIGTERM'); await exits; await rm(dataDir,{recursive:true,force:true}); };
  try {
    const [line] = await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(10000)}), exits.then(()=>{throw Error('Independent Python app exited before readiness')})]);
    const {url} = JSON.parse(line);
    if(testCase.evidence==='conflicting'){
      const db=new DatabaseSync(dbPath);
      try{db.exec(await readFile(new URL('../fixtures/external-validation/conflicting-replica.sql',import.meta.url),'utf8'));}finally{db.close();}
    }
    const post = async input => {
      const res = await fetch(url+'/checkout',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(5000)});
      return {status:res.status,body:await res.json()};
    };
    if (testCase.unrelated) {
      const a=await post({...testCase.input,customer:'customer-B'});
      const b=await post({...testCase.input,request_id:'other-intent'});
      if (a.status!==200 || b.status!==200) throw Error('Failed to establish unrelated records');
    }
    const readRows = () => {
      const db = new DatabaseSync(dbPath,{readOnly:true});
      try { return db.prepare('SELECT id, request_id, customer, item, qty FROM purchases WHERE request_id=? AND customer=? ORDER BY id').all(testCase.input.request_id,testCase.input.customer); }
      finally { db.close(); }
    };
    const readAll = () => {
      const db = new DatabaseSync(dbPath,{readOnly:true});
      try {return db.prepare('SELECT * FROM purchases ORDER BY id').all();}
      finally {db.close();}
    };
    const readReplica=()=>{const db=new DatabaseSync(dbPath,{readOnly:true});try{return db.prepare('SELECT * FROM purchase_replica ORDER BY id').all();}finally{db.close();}};
    return {url,dbPath,dataDir,post,readRows,readAll,readReplica,cleanup,setupMs:performance.now()-start};
  } catch(err) { await cleanup(); throw err; }
}
