import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCount,evaluateObligation,validatePredicate} from '../src/obligations.ts';
import type {EvidenceContext, Observation} from '../src/obligations.ts';

const scope:EvidenceContext={application:'app',run:'run',revision:'r1',effect:'job',request:'q',owner:'alice',collector:'ledger',boundary:10,cutoff:20};
const read=(count:number,complete=true):Observation=>({...scope,kind:'records',count,records:Array.from({length:count},(_,i)=>({id:`r${i}`,identifiers:{"order-id":`b${i}`}})),complete,terminal:complete,observedAt:15});
test('count truth table preserves upper and lower bounds with incomplete observations',()=>{
 for (const [op,value,expected] of [
  ['lte',1,['Supported in tested cases','Supported in tested cases','Refuted']],
  ['gte',1,['Refuted','Supported in tested cases','Supported in tested cases']],
  ['eq',1,['Refuted','Supported in tested cases','Refuted']],
  ['exists',0,['Refuted','Supported in tested cases','Supported in tested cases']],
  ['absent',0,['Supported in tested cases','Refuted','Refuted']]
 ] as const) for (let n=0;n<3;n++) assert.equal(evaluateCount(op,value,n,true),expected[n]);
 assert.equal(evaluateCount('lte',1,0,false),'Unresolved');
 assert.equal(evaluateCount('lte',1,2,false),'Refuted');
 assert.equal(evaluateCount('gte',1,1,false),'Supported in tested cases');
 assert.equal(evaluateCount('eq',1,1,false),'Unresolved');
});
test('scope, completeness, record consistency and telemetry are respected',()=>{
 const pred={kind:'eq',value:1} as const;
 assert.equal(evaluateObligation(pred,scope,[read(1)]).status,'Supported in tested cases');
 for(const change of [{run:'wrong'},{owner:'bob'},{revision:'old'},{request:'wrong'},{application:'wrong'},{collector:'other'},{effect:'delivery'},{observedAt:9},{observedAt:21},{kind:'telemetry' as const},{records:[]}])
   assert.equal(evaluateObligation(pred,scope,[{...read(1),...change}]).status,'Unresolved');
 assert.equal(evaluateObligation({kind:'absent'},scope,[read(0,false)]).status,'Unresolved');
 assert.equal(evaluateObligation({kind:'lte',value:1},scope,[read(2,false)]).status,'Refuted');
 const aggregate={...read(1),kind:'aggregate' as const,records:undefined};
 assert.equal(evaluateObligation(pred,scope,[aggregate]).status,'Supported in tested cases');
 assert.deepEqual(evaluateObligation(pred,scope,[aggregate]).witnesses,[]);
 assert.equal(evaluateObligation(pred,scope,[read(1),read(1)]).status,'Supported in tested cases');
 assert.equal(evaluateObligation(pred,scope,[read(1),read(2)]).reason,'Conflicting observations');
 assert.equal(evaluateObligation(pred,scope,[read(1),{...read(1),records:[{id:'different'}]}]).reason,'Conflicting observations');
});
test('unique business identifiers and trigger conditions cannot be invented',()=>{
 const p={kind:'unique',businessIdentifier:'order-id'} as const;
 const record=read(1);
 assert.equal(evaluateObligation(p,scope,[record,record]).status,'Supported in tested cases');
 assert.equal(evaluateObligation({kind:'unique',businessIdentifier:'other'},scope,[record]).status,'Unresolved');
 assert.equal(evaluateObligation(p,scope,[record,{...record,records:[{id:'r0',identifiers:{'order-id':'changed'}}]}]).status,'Unresolved');
 const duplicate={...read(2),records:[{id:'one',identifiers:{'order-id':'same'}},{id:'two',identifiers:{'order-id':'same'}}]};
 assert.equal(evaluateObligation(p,scope,[{...duplicate,complete:false,terminal:false}]).status,'Refuted');
 const conditional={kind:'required-effect',condition:'successful action',then:{kind:'exists'}} as const;
 assert.equal(evaluateObligation(conditional,scope,[read(0)]).status,'Unresolved');
 assert.equal(evaluateObligation(conditional,scope,[read(0)],{'successful action':'established'}).status,'Refuted');
 assert.equal(evaluateObligation(conditional,scope,[read(0)],{'successful action':'not-established'}).status,'Unresolved');
 assert.throws(()=>validatePredicate({kind:'lte',value:-1}));
 assert.throws(()=>validatePredicate({kind:'unique'}));
});

test('distinct correlated records establish a lower bound without a complete read',()=>{
 const first={...read(1,false),records:[{id:'one'}]};
 const second={...read(1,false),records:[{id:'two'}]};
 const pred={kind:'lte',value:1} as const;
 const contradiction=evaluateObligation(pred,scope,[first,first,second]);
 assert.equal(contradiction.status,'Refuted');
 assert.equal(contradiction.lowerBound,2);
 assert.equal(contradiction.upperBound,undefined);
 assert.deepEqual(contradiction.witnesses,['one','two']);
 assert.equal(evaluateObligation(pred,scope,[first,{...second,request:'another'}]).status,'Unresolved');
 const completeAggregate={...read(1),kind:'aggregate' as const,records:undefined};
 assert.equal(evaluateObligation(pred,scope,[completeAggregate,first,second]).reason,'Conflicting observations');
});

test('current snapshots and terminal evidence have different completeness requirements',()=>{
 const current={...read(0),terminal:false};
 const pred={kind:'absent'} as const;
 assert.equal(evaluateObligation(pred,scope,[current]).status,'Unresolved');
 assert.equal(evaluateObligation(pred,{...scope,boundaryKind:'current'},[current]).status,'Supported in tested cases');
 const precise={...scope,boundary:9007199254740993n,cutoff:9007199254740994n};
 const before={...current,terminal:true,observedAt:9007199254740992n};
 assert.equal(evaluateObligation(pred,precise,[before]).status,'Unresolved');
 assert.equal(evaluateObligation(pred,precise,[{...before,observedAt:precise.boundary}]).status,'Supported in tested cases');
});

test('triggers require explicit establishment and unrelated unknown identities preserve a duplicate proof',()=>{
 const conditional={kind:'required-effect',condition:'constructor',then:{kind:'exists'}} as const;
 assert.equal(evaluateObligation(conditional,scope,[read(0)]).status,'Unresolved');
 assert.equal(evaluateObligation(conditional,scope,[read(0)],JSON.parse('{"constructor":true}')).status,'Unresolved');
 const duplicate=evaluateObligation({kind:'unique',businessIdentifier:'order'},scope,[{
   ...read(3,false),records:[{id:'unidentified'},{id:'one',identifiers:{order:'duplicate'}},{id:'two',identifiers:{order:'duplicate'}}]
 }]);
 assert.equal(duplicate.status,'Refuted');
 assert.deepEqual(duplicate.witnesses,['one','two']);
});
