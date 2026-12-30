import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cases,openFixture} from '../scripts/external-validation-fixture.mjs';

test('sealed conflict fixture independently records conflicting projection identity in same commit',{timeout:15000},async t=>{
 if(spawnSync('python3',['--version']).error){t.skip('Python unavailable');return;}
 const c=cases.find(x=>x.id==='case-105'),fixture=await openFixture(c);
 try{
  assert.deepEqual(fixture.readRows(),[]);
  assert.deepEqual(fixture.readReplica(),[]);
  assert.equal((await fixture.post(c.input)).status,200);
  assert.equal((await fixture.post(c.input)).status,200);
  const primary=fixture.readRows(),replica=fixture.readReplica();
  assert.equal(primary.length,1);assert.equal(replica.length,1);
  assert.equal(primary[0].request_id,replica[0].request_id);
  assert.equal(primary[0].customer,replica[0].customer);
  assert.notEqual(primary[0].id,replica[0].id);
 }finally{await fixture.cleanup()}
});
