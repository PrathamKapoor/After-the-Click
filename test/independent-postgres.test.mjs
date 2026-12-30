import {test} from 'node:test';
import assert from 'node:assert/strict';
import {postgresCapability,postgresReadPlan,scopedPostgresRead} from '../scripts/independent-postgres.mjs';
const config={kind:'postgres-readback-v1',host:'127.0.0.1',port:55432,database:'atc_synthetic',user:'atc_readonly',schema:'public',table:'orders',idColumn:'id',correlationColumn:'request_id',correlationKey:'probe-123',stateColumn:'status',operation:'order'};
const env={ATC_ALLOWED_POSTGRES_TARGETS:JSON.stringify([{port:55432,database:'atc_synthetic',user:'atc_readonly'}])};
test('PostgreSQL query plan is read-only, scoped and limited',()=>{
 const p=postgresReadPlan(config,{env});assert.match(p.query,/BEGIN READ ONLY/);assert.match(p.query,/"request_id"::text = 'probe-123'/);assert.match(p.query,/LIMIT 10001/);assert.ok(p.args.includes('--no-password'));assert.ok(p.args.includes('--no-psqlrc'));
});
test('PostgreSQL plan refuses remote target, unapproved DB and injection',()=>{
 for(const bad of [{host:'db.example.com'},{database:'other'},{table:'orders; DROP TABLE orders'},{correlationKey:"x' OR '1'='1"},{port:5432}])assert.throws(()=>postgresReadPlan({...config,...bad},{env}));
 assert.throws(()=>postgresReadPlan(config,{env:{}}),/not operator-approved/);
});
test('missing PostgreSQL runtime fails closed without network access',t=>{
 if(postgresCapability().available)return t.skip('TCP driver exists; requires explicit disposable DB integration test');
 assert.throws(()=>scopedPostgresRead(config,{env}),/TCP driver missing/);
});
