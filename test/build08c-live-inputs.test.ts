import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildReviewedRetry, checkpointInput } from '../scripts/build08c-live-inputs.ts';

const hex = 'a'.repeat(64);
const record = {id:'ticket-1',status:'Confirmed',passId:'test-pass'};
const stage = {observedNs:'200',tickets:[record],held:1,used:0,requestRecorded:true,pass:{id:'test-pass'}};
const arm = {arm:'delayed-success',ownerSha256:'test-owner',requestSha256:'test-request',actionSha256:hex,
  requestBodySha256:hex, phases:[
    {phase:'first',delivery:'withheld',startedNs:'100',response:{status:200,receivedNs:'120'},readback:{...stage,observedNs:'121'}},
    {phase:'same-key-retry',startedNs:'130',response:{status:200,receivedNs:'190'},readback:stage}
  ]};
const capture = {variant:'authentic',configDigest:hex,executedSourceHashes:{'src/lib/pickup-store.ts':hex},arms:[arm]};

test('checkpoint input records holds as witnesses derived from active tickets',()=>{
  const input=checkpointInput(capture,arm,arm.phases[1],'held',1);
  assert.equal(input.schemaVersion,2);
  assert.equal(input.context.boundary,'190');
  assert.deepEqual(input.observations[0].records,[{id:'ticket-1'}]);
  assert.throws(()=>checkpointInput(capture,arm,{...arm.phases[1],readback:{...stage,held:2}},'held',1),/derived/);
});

test('reviewed pair verifies matching business action and respects omitted readback',()=>{
  const mutant={...capture,variant:'seeded-mutant',arms:[{...arm,requestSha256:'test-other'}]};
  const input=buildReviewedRetry(capture,mutant,'delayed-success',false);
  assert.equal(input.schemaVersion,2);
  assert.equal(input.comparison.baseline.cases[0].payloadDigest,input.comparison.candidate.cases[0].payloadDigest);
  assert.notEqual(input.comparison.baseline.cases[0].logicalRequest,input.comparison.candidate.cases[0].logicalRequest);
  assert.deepEqual(input.readbacks,[]);
  assert.throws(()=>buildReviewedRetry(capture,{...mutant,arms:[{...arm,actionSha256:'b'.repeat(64)}]},'delayed-success',true),/action/);
});
