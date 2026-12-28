import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { proveNative503 } from '../scripts/cooked-harness.mjs';

test('native 503 boundary requires matching independent prewrite snapshots', () => {
  const before={payloadDigest:'a',ticket:0,requestRecorded:false,observedNs:'1'};
  const failure={...before,observedNs:'2'};
  assert.deepEqual(proveNative503(before,failure,503,200,'busy'), {firstStatus:503,retryStatus:200,firstError:'busy',beforeObservedNs:'1',failureObservedNs:'2',beforePayloadDigest:'a',failurePayloadDigest:'a',beforeTickets:0,failureTickets:0,beforeReceipt:false,failureReceipt:false});
  for (const changed of [{payloadDigest:'b'}, {ticket:1}, {requestRecorded:true}])
    assert.equal(proveNative503(before,{...failure,...changed},503,200,'busy'),undefined);
  assert.equal(proveNative503(before,failure,200,200),undefined);
  assert.equal(proveNative503(before,failure,503,503),undefined);
});
