import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {evaluateObligation} from '../src/platform/obligations.ts';
const digest=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const pinnedRevision='9016008fe72f8beda0ceb06d33056025e92b8fb4',pinnedInventory='426f5ce45c4a3352028195b173deb7991599d41b04d58c40299ab99d97e4e8ff';
const h=x=>createHash('sha256').update(x).digest('hex');
export function verifyJourney(bytes,anchor){
 assert.match(anchor,/^[0-9a-f]{64}$/);assert.equal(h(bytes),anchor,'recorded asset bytes differ from approved release anchor');
 const j=JSON.parse(bytes);assert.equal(j.sourceRevision,pinnedRevision);assert.match(j.runId,uuid);assert.equal(j.mode,'recorded-local');assert.equal(j.synthetic,true);assert.equal(j.schema,'atc.cooked-journey.v1');
 assert.deepEqual(j.cases.map(x=>x.id),['A','B','C','D']);assert.equal(new Set(j.cases.map(x=>x.runId)).size,4);assert.equal(new Set(j.cases.map(x=>x.correlation)).size,4);
 const expected={A:'supported',B:'contradicted',C:'unresolved',D:'supported'};
 for(const c of j.cases){
  assert.match(c.runId,uuid);assert.match(c.correlation,digest);assert.equal(c.sourceInventory,pinnedInventory);
  assert.equal(c.variant,c.id==='A'?'original':c.id==='D'?'seed-applied-then-repaired':'intentional-seed');
  assert.equal(c.attempts.length,2);assert.deepEqual(c.attempts.map(x=>x.phase),['initial','retry']);assert.equal(c.attempts[1].status,200);assert.match(c.attempts[0].requestDigest,digest);assert.equal(c.attempts[0].status,undefined);
  assert.equal(c.observations.length,1);assert.match(c.observations[0].recordDigest,digest);
  const {receiptDigest,...raw}=c;assert.equal(h(JSON.stringify(raw)),receiptDigest,'case receipt changed');
  assert.equal(c.sourceRevision,j.sourceRevision);assert.match(c.sourceDigest,/^[0-9a-f]{64}$/);assert.match(c.sourceInventory,/^[0-9a-f]{64}$/);
  assert.deepEqual(c.attempts.map(x=>x.visible),['response-lost','success']);assert.equal(c.attempts[0].requestDigest,c.attempts[1].requestDigest);
  assert.equal(c.observations[0].phase,'first-commit-before-client-reply');assert.equal(c.observations[0].scope,c.correlation);assert.equal(c.observations[0].count,1);
  const e=evaluateObligation(JSON.stringify({effect:'scoped_pickup_ticket',expectation:'count_at_most_one'}),c.evidence,{effectId:'scoped_pickup_ticket',operation:'same-key pickup retry',correlationKey:c.correlation,correlationScope:c.runId,expectedRevisionDigest:c.sourceDigest,actualRevisionDigest:c.sourceDigest});
  assert.equal(e.verdict,expected[c.id]);assert.equal(c.verdict,e.verdict);
  if(c.id==='C'){
   assert.deepEqual([c.before,c.after,c.ledger,c.terminalRead],[null,null,null,null]);assert.equal(c.records.length,0);assert.equal(c.evidence.length,0);continue;
  }
  assert.equal(c.before,0);assert.equal(c.after,c.id==='B'?2:1);assert.equal(c.records.length,c.after);assert.equal(c.evidence.length,1);
  assert.equal(c.terminalRead.collector,'read-only SQLite:state/pickup:v1.orders by owner');assert.match(c.terminalRead.statePayloadDigest,digest);
  const e0=c.evidence[0];assert.match(e0.id,uuid);assert.equal(e0.collector,'sqlite');assert.equal(e0.payload.collectorId,'cooked_scoped_sqlite');assert.equal(e0.payload.table,'state');assert.equal(e0.authority,'primary-record');assert.equal(e0.completeness,'full');assert.equal(e0.withdrawn,false);
  assert.ok(c.records.every(x=>uuid.test(x.id)&&x.status==='Confirmed'));
  assert.equal(c.ledger.collector,'read-only SQLite:synthetic_debits');assert.ok(c.ledger.rows.every(x=>uuid.test(x.id)));assert.equal(new Set(c.ledger.rows.map(x=>x.id)).size,c.ledger.rows.length);
  assert.deepEqual(c.evidence[0].payload.rows.map(x=>x.id),c.records.map(x=>x.id));assert.equal(new Set(c.records.map(x=>x.id)).size,c.after);
  assert.ok(c.records.every(x=>x.totalRupees===699));assert.equal(c.ledger.simulated,true);assert.equal(c.ledger.unit,'INR');
  assert.equal(c.ledger.rows.length,c.records.length);assert.deepEqual(c.ledger.rows.map(x=>x.ticketId),c.records.map(x=>x.id));assert.ok(c.ledger.rows.every(x=>x.amountRupees===699));
  assert.equal(c.ledger.totalRupees,c.ledger.rows.reduce((n,x)=>n+x.amountRupees,0));
 }
 const [a,b,c,d]=j.cases;assert.equal(a.sourceDigest,'9d925610ab73951a222bf438f48e033576cc9b06082bee67d03ada29ac761dda');
 assert.match(d.unaffectedControl.stateDigest,digest);assert.match(d.unaffectedControl.correlation,digest);assert.match(d.unaffectedControl.id,uuid);assert.equal(b.sourceDigest,c.sourceDigest);assert.equal(a.sourceDigest,d.sourceDigest);assert.notEqual(a.sourceDigest,b.sourceDigest);assert.deepEqual(d.repair,{before:b.sourceDigest,after:a.sourceDigest});
 assert.notEqual(d.unaffectedControl.correlation,d.correlation);assert.notEqual(d.unaffectedControl.id,d.records[0].id);assert.deepEqual([d.unaffectedControl.before,d.unaffectedControl.after,d.unaffectedControl.originalIdsUnchanged],[0,1,true]);
 return {status:'pass',revision:j.sourceRevision,cases:j.cases.map(c=>({id:c.id,verdict:c.verdict,tickets:c.after,simulatedDebitRupees:c.ledger?.totalRupees??null}))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const bytes=readFileSync('judge-web/public/evidence/cooked-journey-v1.json'),a=readFileSync('judge-web/src/cookedJourneyAnchor.ts','utf8').match(/= '([a-f0-9]{64})'/)[1];
 console.log(JSON.stringify(verifyJourney(bytes,a),null,2));
}
