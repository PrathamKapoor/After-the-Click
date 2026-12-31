import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createLibraryApp } from '../src/library/http.ts';
import { libraryClaim, libraryManifests } from '../src/library/workflow.ts';
import { evaluate } from '../src/evaluate.ts';
import { judgeDigest } from '../src/judge-contract.ts';

const defaultOutput=`atc-library-replay-${Date.now()}-${Math.random().toString(36).slice(2,10)}.json`;
const output=process.argv[2]??defaultOutput;
assert.ok(output,'Usage: node scripts/capture-library-replay.mjs [output.json] (a fresh dated output is allocated when omitted)');
const root=mkdtempSync(join(tmpdir(),'atc-library-replay-'));
const collection=[];
function readRows(filename){
  const db=new DatabaseSync(filename,{readOnly:true});
  try {
    const reservations=db.prepare('SELECT id, attempt FROM reservations WHERE item=? ORDER BY id').all('demo-book');
    const pickup=db.prepare('SELECT q.id, q.attempt FROM pickup_queue q JOIN reservations r ON r.id=q.reservation_id WHERE r.item=? ORDER BY q.attempt').all('demo-book');
    const stock=db.prepare('SELECT available FROM inventory WHERE item=?').get('demo-book');
    assert.equal(stock.available,2-reservations.length);
    return [...reservations.map(row=>({...row,effect:'reservation'})),...pickup.map(row=>({...row,effect:'pickup'}))];
  } finally { db.close(); }
}
try {
  for(const schedule of ['saved','closed','late_save','late_stop']){
    const sides=[];
    for(const [index,manifest] of libraryManifests.entries()){
      let tick=0;
      const fixture=createLibraryApp(root,manifest,schedule,()=>++tick);
      try {
        const origin=await fixture.listen();
        const submit=()=>fetch(`${origin}/reservations`,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({item:'demo-book',key:'example-request'}),signal:AbortSignal.timeout(3000)});
        const attempts=[];
        for(let attempt=1;attempt<=2;attempt++){
          const response=await submit();
          attempts.push({attempt,status:response.status,...await response.json()});
        }
        assert.deepEqual(attempts.map(item=>item.status),[504,200]);
        const captured=fixture.evidence();
        const rows=readRows(fixture.ledger);
        assert.deepEqual(rows.toSorted((a,b)=>a.id.localeCompare(b.id)),captured.records.toSorted((a,b)=>a.id.localeCompare(b.id)));
        const runId=`library-${schedule}-${index+1}`;
        const aliases=new Map(rows.map((record,i)=>[record.id,`${runId}-row-${i+1}`]));
        const run={...captured,id:runId,records:rows.map(record=>({...record,id:aliases.get(record.id)})),
          trace:captured.trace.map(event=>({...event,run:runId,logical:runId,attemptId:`${runId}:${event.attempt}`,
            record:event.record?aliases.get(event.record):undefined})),
          ledgerReads:captured.ledgerReads.map(read=>({...read,recordIds:rows.filter(row=>row.effect===read.effect).map(row=>aliases.get(row.id))}))};
        const verdict=evaluate({...libraryClaim,requiredSchedules:[schedule]},manifest,[run],1);
        assert.ok(verdict.clauses.every(clause=>clause.tested===1));
        sides.push({manifest,attempts,run});
      } finally { await fixture.close(); }
    }
    collection.push({schedule,sides});
  }
  const sourceFiles=['http.ts','lending.ts','storage.ts','workflow.ts'].map(file=>({file:`src/library/${file}`,
    sha256:createHash('sha256').update(readFileSync(new URL(`../src/library/${file}`, import.meta.url))).digest('hex')}));
  const body={schema:'atc.library.replay/1',capturedAt:new Date().toISOString(),mode:'recorded-internal-synthetic',
    collector:'loopback HTTP plus independent SQLite query',sourceFiles,claim:libraryClaim,cases:collection};
  writeFileSync(output,JSON.stringify({...body,digest:await judgeDigest(body)})+'\n');
  console.log('Library replay written to', output);
} finally { rmSync(root,{recursive:true,force:true}); }
