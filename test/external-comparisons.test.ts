import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExternalComparison } from '../src/external-comparisons.ts';

const hash='a'.repeat(64);
const phrase='at most one notice';
const text='After timeout, retry once. You will get at most one notice.';
const base={schemaVersion:1,project:'audit-reservation',action:'reserve',policy:'demo-1',
  claim:{schemaVersion:1,id:'guide',revision:1,text,audience:'guest',trigger:'timeout',retryCount:1,retryWindowMs:60000,boundary:'terminal',confirmed:true,requiredCases:[{scenario:'saved',repetition:1}],
    clauses:[{effect:'notice',unit:'durable records',operator:'lte',value:1,text:phrase,start:text.indexOf(phrase),end:text.indexOf(phrase)+phrase.length}]},
  baseline:{revision:'release-31',sourceDigest:hash,configDigest:hash,adapter:'local-v1',cases:[{scenario:'saved',repetition:1,logicalRequest:'req-A',cutoffNs:'200',payloadDigest:hash,attempts:2}]},
  candidate:{revision:'release-42',sourceDigest:hash,configDigest:hash,adapter:'local-v1',cases:[{scenario:'saved',repetition:1,logicalRequest:'req-B',cutoffNs:'200',payloadDigest:hash,attempts:2}]}
};
test('external pair requires independently supplied matching authoritative collector',()=>{
  const a=evaluateExternalComparison(base,'engineer');
  assert.equal(a.finding,'Unresolved comparison');
  const b=evaluateExternalComparison(base,'engineer',(side,caseEntry)=>({
    project:'audit-reservation',action:'reserve',revision:side.revision,sourceDigest:hash,configDigest:hash,scenario:caseEntry.scenario,
    repetition:caseEntry.repetition,logicalRequest:caseEntry.logicalRequest,cutoffNs:'200',completedNs:'100',terminalAttempts:[1,2],
    intent:{owner:'owner',retryOwner:'owner',requestKey:'key',retryKey:'key',payloadDigest:hash,retryPayloadDigest:hash,firstNs:'20',retryNs:'30'},
    reads:[{effect:'notice',count:side.revision==='release-31'?1:2,observedNs:'150',complete:true,records:side.revision==='release-31'?['row-a']:['row-b','row-c']}]
  }));
  assert.equal(b.finding,'Regression');
  assert.equal(b.candidate.clauses[0].status,'Refuted');
});
test('reject stale spans and mismatched pair context; untrusted readbacks cannot establish facts',()=>{
  const stale=structuredClone(base); stale.claim.text+=' edited';
  stale.claim.clauses[0].start++;
  assert.throws(()=>evaluateExternalComparison(stale,'engineer'),/claim.clauses/);
  const mismatch=structuredClone(base); mismatch.candidate.cases[0].payloadDigest='b'.repeat(64);
  assert.throws(()=>evaluateExternalComparison(mismatch,'engineer'),/payloadDigest/);
  const forged=structuredClone(base);
  Object.assign(forged.candidate.cases[0],{reads:[{effect:'notice',count:2,authority:'trusted-ledger'}]});
  assert.equal(evaluateExternalComparison(forged,'engineer').finding,'Unresolved comparison');
  assert.throws(()=>evaluateExternalComparison(base,'student' as never),/role/);
});


test('independent witness survives incomplete baseline and unsafe or conflicting reads remain unresolved',()=>{
  const input=structuredClone(base);
  const makeRead=(side: {revision:string}, c:{scenario:string;repetition:number;logicalRequest:string})=>({
    project:'audit-reservation',action:'reserve',revision:side.revision,sourceDigest:hash,configDigest:hash,scenario:c.scenario,
    repetition:c.repetition,logicalRequest:c.logicalRequest,cutoffNs:'200',completedNs:'100',terminalAttempts:[1,2],
    intent:{owner:'owner',retryOwner:'owner',requestKey:'key',retryKey:'key',payloadDigest:hash,retryPayloadDigest:hash,firstNs:'20',retryNs:'30'},
    reads:[{effect:'notice',count:2,observedNs:'150',complete:true,records:['row-b','row-c']}]
  });
  const result=evaluateExternalComparison(input,'reviewer',(side,c)=>side.revision==='release-42'?makeRead(side,c):undefined);
  assert.equal(result.finding,'Unresolved comparison');
  assert.equal(result.candidate.status,'Refuted');
  const stale=evaluateExternalComparison(input,'reviewer',(side,c)=>({...makeRead(side,c),completedNs:'201'}));
  assert.equal(stale.candidate.status,'Unresolved');
  const future=evaluateExternalComparison(input,'reviewer',(side,c)=>{
    const reading=makeRead(side,c);
    reading.reads[0].observedNs='201';
    return reading;
  });
  assert.equal(future.candidate.status,'Unresolved');
  const conflict=evaluateExternalComparison(input,'reviewer',(side,c)=>{
    const reading=makeRead(side,c);
    reading.reads.push({effect:'notice',count:1,observedNs:'150',complete:true,records:['row-d']});
    return reading;
  });
  assert.equal(conflict.candidate.status,'Unresolved');
  const wrongScope=evaluateExternalComparison(input,'reviewer',(side,c)=>({...makeRead(side,c),project:'other'}));
  assert.equal(wrongScope.candidate.status,'Unresolved');
  const malformed=evaluateExternalComparison(input,'reviewer',(side,c)=>{
    const reading=makeRead(side,c);
    reading.reads.push({effect:'notice',count:1,observedNs:'150',complete:true,records:[]});
    return reading;
  });
  assert.equal(malformed.candidate.status,'Unresolved');
  const conflictingWitness=evaluateExternalComparison(input,'reviewer',(side,c)=>{
    const reading=makeRead(side,c);
    reading.reads.push({effect:'notice',count:2,observedNs:'150',complete:true,records:['row-x','row-y']});
    return reading;
  });
  assert.equal(conflictingWitness.candidate.status,'Unresolved');
});

test('external count predicates preserve zero, exact and upper bound semantics',()=>{
  for (const [operator,count,expected] of [
    ['lte',0,'Supported in tested cases'],['gte',0,'Refuted'],['exists',0,'Refuted'],
    ['absent',0,'Supported in tested cases'],['eq',0,'Refuted'],['eq',1,'Supported in tested cases'],['eq',2,'Refuted']
  ] as const) {
    const input=structuredClone(base);
    input.claim.clauses[0].operator=operator;
    const result=evaluateExternalComparison(input,'engineer',(side,item)=>({
      project:input.project,action:input.action,revision:side.revision,sourceDigest:hash,configDigest:hash,
      scenario:item.scenario,repetition:item.repetition,logicalRequest:item.logicalRequest,cutoffNs:'200',completedNs:'100',terminalAttempts:[1,2],
      intent:{owner:'owner',retryOwner:'owner',requestKey:'key',retryKey:'key',payloadDigest:hash,retryPayloadDigest:hash,firstNs:'20',retryNs:'30'},
      reads:[{effect:'notice',count,observedNs:'150',complete:true,records:Array.from({length:count},(_,i)=>'row-'+i)}]
    }));
    assert.equal(result.candidate.clauses[0].status,expected,operator+' '+count);
  }
});
