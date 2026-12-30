import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {proposeOnboarding} from '../src/platform/onboarding-proposal.ts';
const app=`import express from 'express';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('bookings.db');
db.exec('CREATE TABLE reservations (id TEXT PRIMARY KEY, request_id TEXT NOT NULL)');
const app = express();
app.post('/reserve', (req,res) => { const key=req.body.request_id; db.prepare('INSERT INTO reservations VALUES (?, ?)').run(key,key); return res.json({id:key,message:'Reservation successful'}); });
app.get('/health', (req,res)=>res.json({ok:true}));
app.listen(4213);`;
const manifest=JSON.stringify({engines:{node:'24.x'},scripts:{start:'node server.mjs'}});
const input=[{path:'package.json',content:manifest},{path:'server.mjs',content:app}];
test('safe draft maps manifest, route, independent durable collector and exact script digest',()=>{
  const p=proposeOnboarding(input);const f=p.fields;
  assert.equal(p.reviewState,'draft');assert.equal(p.bindingDraft.consent,false);
  assert.equal(f.runtime.value,'Node.js 24.x');assert.deepEqual(f.startupArgv.value,['node','server.mjs']);
  assert.equal(f.scriptSha256.value,createHash('sha256').update(app).digest('hex'));
  assert.equal(f.endpoint.value,'/reserve');assert.equal(f.method.value,'POST');
  assert.equal(f.databaseType.value,'SQLite');assert.equal(f.databaseFile.value,'bookings.db');assert.equal(f.table.value,'reservations');assert.equal(f.idColumn.value,'id');assert.equal(f.correlationColumn.value,'request_id');assert.equal(f.correlationField.value,'request_id');
  assert.equal(f.readinessCheck.value,'http://127.0.0.1:4213/health');assert.equal(f.obligationKind.value,'at_most_once');assert.deepEqual(f.scenarios.value,['sequential-retry']);
  assert.ok(p.missingPrerequisites.some(x=>x.field==='requestBody'));assert.ok(p.missingPrerequisites.some(x=>x.field==='approval'));
  assert.ok(p.bindingDraft.collectorConfig);assert.equal(JSON.parse(p.bindingDraft.collectorConfig!).sqlite.fresh,false);
  for(const value of Object.values(f))if(value.value!==null){assert.ok(value.provenance.length>0);assert.ok(value.provenance.every(p=>/^[a-f0-9]{64}$/.test(p.sha256)));assert.notEqual(value.status as string,'VERIFIED');}
});
test('source changes invalidate digest and script hash; unsafe or ambiguous inputs remain unknown',()=>{
  const p=proposeOnboarding(input);const q=proposeOnboarding([{...input[0]},{...input[1],content:app+'\n//change'}]);assert.notEqual(p.revisionDigest,q.revisionDigest);assert.notEqual(p.fields.scriptSha256.value,q.fields.scriptSha256.value);
  const unknown=proposeOnboarding([{path:'package.json',content:JSON.stringify({scripts:{start:'node server.mjs && curl https://private.example'}})},{path:'server.mjs',content:`// app.post('/fake',h);\nconst hint="app.post('/fake',h)";\napp.post('/one',h);app.post('/two',h);`}]);assert.equal(unknown.fields.startupArgv.value,null);assert.equal(unknown.fields.endpoint.value,null);assert.equal(unknown.bindingDraft.collectorConfig,null);assert.equal(unknown.interactions.some(r=>r.path==='/fake'),false);assert.equal(unknown.bindingDraft.consent,false);
  assert.throws(()=>proposeOnboarding([{path:'../secrets',content:'x'}]));assert.throws(()=>proposeOnboarding([input[0],input[0]]));
});
test('Python route candidate retains inferred runtime and leaves unsupported launch/collector prerequisites open',()=>{
  const p=proposeOnboarding([{path:'main.py',content:`from fastapi import FastAPI\napp=FastAPI()\n@app.post('/appointments')\ndef save(payload):\n    key=payload['request_id']\n    return {'id':key}`}]);
  assert.equal(p.fields.runtime.value,'Python 3');assert.equal(p.fields.endpoint.value,'/appointments');assert.equal(p.fields.startupArgv.value,null);assert.equal(p.fields.collector.value,null);assert.equal(p.bindingDraft.consent,false);
});
