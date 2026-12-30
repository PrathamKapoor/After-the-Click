import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {verifyJourney} from '../scripts/verify-cooked-journey-receipt.mjs';
import {orderedEvents} from '../scripts/verify-ordered-events.mjs';
import {makePortableApproval,approvalDigest,runPortableExperiment} from '../scripts/portable-failure-adapters.mjs';
const h=x=>createHash('sha256').update(x).digest('hex');
const read=()=>readFileSync(new URL('../judge-web/public/evidence/cooked-journey-v1.json',import.meta.url));
const anchor=readFileSync(new URL('../judge-web/src/cookedJourneyAnchor.ts',import.meta.url),'utf8').match(/= '([a-f0-9]{64})'/)[1];
test('Cooked captured real asset obeys evaluator, ledger, repair, scope and digest invariants',()=>{assert.equal(verifyJourney(read(),anchor).cases.length,4);});
test('mutated recorded bytes and internally rehashed receipt swapping scopes are rejected',()=>{
 const j=JSON.parse(read());j.cases[0].ledger.totalRupees=1398;assert.throws(()=>verifyJourney(JSON.stringify(j),anchor));
 const x=JSON.parse(read());x.cases[0].evidence=x.cases[1].evidence;const c=x.cases[0];delete c.receiptDigest;c.receiptDigest=h(JSON.stringify(c));
 const bytes=JSON.stringify(x);assert.throws(()=>verifyJourney(bytes,h(bytes)));
});
test('explicitly withheld charge amounts cannot be replaced with a synthetic zero',()=>{
 const j=JSON.parse(read());const c=j.cases[2];c.after=0;delete c.receiptDigest;c.receiptDigest=h(JSON.stringify(c));const text=JSON.stringify(j);assert.throws(()=>verifyJourney(text,h(text)));
});
test('reversed event versions, separate workers and durable high-water cursor distinguish seeded fault and missing output',()=>{
 for(const [variant,v] of Object.entries({healthy:'supported','seeded-defect':'contradicted',insufficient:'unresolved'})){const r=orderedEvents(variant);assert.equal(r.verdict,v);assert.deepEqual(r.reads.at(-1).arrivals,[2,1]);if(variant==='insufficient')assert.deepEqual(r.evidence,[]);}
});
test('unapproved target, mode or modified limits refused before launch',async()=>{
 assert.throws(()=>makePortableApproval('../other','lost-response','healthy'));assert.throws(()=>makePortableApproval('documents','exec','healthy'));
 const cap=makePortableApproval('documents','stale-cache','healthy',42);await assert.rejects(runPortableExperiment({...cap,requestLimit:100},approvalDigest(cap)),/approval/);
 await assert.rejects(runPortableExperiment({...cap,wallMs:0},approvalDigest({...cap,wallMs:0})),/approval/);
});
test('stale cache does not mask document queue duplicate; terminal withholding returns unknown, not zero',async t=>{
 if(!existsSync(new URL('../fixtures/independent-async-documents/node_modules/express/package.json',import.meta.url))){t.skip('Install locked independent document fixture');return;}
 for(const v of ['seeded-defect','insufficient']){
  const cap=makePortableApproval('documents','stale-cache',v,41);const r=await runPortableExperiment(cap,approvalDigest(cap));assert.equal(r.verdict,v==='insufficient'?'unresolved':'contradicted');
  assert.ok(r.reads.some(x=>x.phase==='primary-has-effect'&&x.rowCount===1));if(v==='insufficient')assert.ok(!r.reads.some(x=>x.phase==='terminal'));
 }
});
test('new release capture cannot bless malformed terminal, client response, boundary digest or duplicate debit identities',()=>{
 for(const mutate of [
  j=>{j.cases[0].terminalRead=null;},j=>{j.cases[0].attempts[1].status=503;},
  j=>{delete j.cases[2].observations[0].recordDigest;},j=>{j.cases[1].ledger.rows[1].id=j.cases[1].ledger.rows[0].id;},
  j=>{j.cases[0].ledger.collector='other';},j=>{j.cases[0].sourceInventory='A'.repeat(64);}
 ]){
  const j=JSON.parse(read());mutate(j);for(const c of j.cases){delete c.receiptDigest;c.receiptDigest=h(JSON.stringify(c));}
  const bytes=JSON.stringify(j);assert.throws(()=>verifyJourney(bytes,h(bytes)));
 }
});
