import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewedObligations} from '../src/guidance-review.ts';

test('reviewed obligations require explicit evidence and stable unique identities',()=>{
 const obligation={id:'ticket',semanticVersion:'1',effect:'ticket',predicate:'eq',value:1,unit:'records',evidenceRequirements:['terminal durable readback']};
 assert.deepEqual(reviewedObligations([obligation]),[obligation]);
 assert.throws(()=>reviewedObligations([obligation,obligation]));
 assert.throws(()=>reviewedObligations([{...obligation,evidenceRequirements:[]}]));
 assert.throws(()=>reviewedObligations([{...obligation,predicate:'guessed'}]));
});

test('structured uniqueness and conditional rules require explicit specifications',()=>{
 const base={id:'job',semanticVersion:'1',effect:'job',value:1,unit:'records',evidenceRequirements:['ledger']};
 assert.throws(()=>reviewedObligations([{...base,predicate:'unique'}]));
 const unique={...base,predicate:'unique',predicateSpec:{kind:'unique',businessIdentifier:'order-id'}};
 assert.deepEqual(reviewedObligations([unique]),[unique]);
 const conditional={...base,predicate:'required-effect',predicateSpec:{kind:'required-effect',condition:'success',then:{kind:'exists'}}};
 assert.deepEqual(reviewedObligations([conditional]),[conditional]);
 assert.throws(()=>reviewedObligations([{...conditional,predicateSpec:{kind:'required-effect',condition:'',then:{kind:'exists'}}}]));
});
