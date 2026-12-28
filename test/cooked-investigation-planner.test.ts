import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planCookedInvestigation } from '../src/cooked-investigation-planner.ts';
import type { InvestigationCheckResult, InvestigationOutcome, InvestigationTool } from '../src/cooked-investigation-planner.ts';
import type { ReviewedObligation } from '../src/guidance-review.ts';
import { evaluateCount } from '../src/obligations.ts';

const ticket:ReviewedObligation={id:'ticket-promise',effect:'ticket',semanticVersion:'1',unit:'tickets',predicate:'eq',value:1,
  evidenceRequirements:['cooked-sqlite-v1']};
const held:ReviewedObligation={...ticket,id:'held-promise',effect:'held',unit:'credits'};
const tools:InvestigationTool[]=[{id:'retry-scope',cost:1},{id:'ticket-existence',cost:1},{id:'ticket-records',cost:2},
  {id:'held-credits',cost:2},{id:'terminal-records',cost:5}];
const scope:InvestigationCheckResult={id:'retry-scope',available:true,summary:'Matched scope for both releases.'};
const records={id:'ticket-records',available:true,summary:'Distinct scoped ticket records.'} as const;
const terminal={id:'terminal-records',available:true,summary:'Complete ticket and held projections inspected.'} as const;
const complete=(obligation:ReviewedObligation,status:InvestigationOutcome['status']):InvestigationOutcome=>
  ({id:obligation.id,effect:obligation.effect,status});
const initial={obligations:[ticket],outcomes:{baseline:[],candidate:[]},checks:[],tools,remainingBudget:9};

test('the planner requires retry scope before any downstream check',()=>{
  const checking=planCookedInvestigation(initial);
  assert.equal(checking.next?.id,'retry-scope');
  assert.equal(checking.next?.cost,1);
  assert.match(checking.next?.reason ?? '',/matches the original owner/);
  assert.deepEqual(checking.possibilities.map(item=>item.possibleStatuses),[
    ['Supported in tested cases','Refuted'],['Supported in tested cases','Refuted']]);

  const unavailable=planCookedInvestigation({...initial,checks:[{...scope,available:false,summary:'Conflicting text alone'}]});
  assert.equal(unavailable.stop?.code,'evidence-unavailable');
  assert.equal(unavailable.next,undefined);
  assert.match(unavailable.stop?.reason ?? '',/trusted saved-response and retry match/);
  assert.equal(planCookedInvestigation({...initial,tools:tools.slice(1)}).stop?.code,'evidence-unavailable');
});

test('a single authorized witness can settle existence without complete records',()=>{
  const exists={...ticket,predicate:'exists' as const};
  const known=complete(exists,'Supported in tested cases');
  const stage={...initial,obligations:[exists],checks:[scope]};
  assert.equal(planCookedInvestigation(stage).next?.id,'ticket-existence');
  const existence={id:'ticket-existence',available:true,summary:'One correlated ticket for each release.'} as const;
  const done=planCookedInvestigation({...stage,checks:[scope,existence],outcomes:{baseline:[known],candidate:[known]}});
  assert.equal(done.stop?.code,'resolved');
  assert.equal(done.next,undefined);
  assert.deepEqual(done.possibilities.map(item=>item.possibleStatuses),[['Supported in tested cases'],['Supported in tested cases']]);

  const missingBaseline=planCookedInvestigation({...stage,checks:[scope,existence],outcomes:{baseline:[],candidate:[known]}});
  assert.equal(missingBaseline.next?.id,'terminal-records');
});

test('saved-response statuses need a scoped read capable of proving them',()=>{
  const outcomes={baseline:[complete(ticket,'Supported in tested cases')],candidate:[complete(ticket,'Refuted')]};
  const stale=planCookedInvestigation({...initial,outcomes,checks:[terminal]});
  assert.equal(stale.next?.id,'retry-scope');
  const noScopedEvidence=planCookedInvestigation({...initial,outcomes,checks:[terminal,scope]});
  assert.deepEqual(noScopedEvidence.possibilities.map(item=>item.possibleStatuses),[
    ['Supported in tested cases','Refuted'],['Supported in tested cases','Refuted']]);
  assert.equal(noScopedEvidence.next?.id,'ticket-records');

  const partial=planCookedInvestigation({...initial,outcomes,checks:[scope,records]});
  assert.deepEqual(partial.possibilities.map(item=>item.possibleStatuses),[
    ['Supported in tested cases','Refuted'],['Refuted']]);
  assert.equal(partial.next?.id,'terminal-records');
  assert.equal(planCookedInvestigation({...initial,outcomes,checks:[scope,terminal]}).stop?.code,'resolved');
});

test('the planner replans from lower-bound proof and keeps both release outcomes visible',()=>{
  const stage={...initial,checks:[scope]};
  assert.equal(planCookedInvestigation(stage).next?.id,'ticket-records');
  const records={id:'ticket-records',available:true,summary:'One reference record and two distinct candidate records.'} as const;
  const partial={...stage,checks:[scope,records],outcomes:{baseline:[],candidate:[complete(ticket,'Refuted')]}};
  const plan=planCookedInvestigation(partial);
  assert.equal(plan.next?.id,'terminal-records');
  assert.match(plan.next?.reason ?? '',/completeness/);
  assert.deepEqual(plan.possibilities.map(item=>item.possibleStatuses),[
    ['Supported in tested cases','Refuted'],['Refuted']]);

  const changeCosts=tools.map(tool=>tool.id==='terminal-records' ? {...tool,cost:2} : tool);
  assert.equal(planCookedInvestigation({...stage,tools:changeCosts}).next?.id,'terminal-records');
  assert.equal(planCookedInvestigation({...stage,tools:tools.filter(tool=>tool.id!=='ticket-records')}).next?.id,'terminal-records');
  assert.equal(planCookedInvestigation({...partial,remainingBudget:4}).stop?.code,'budget');
});

test('derived held credits use their own predicate without repeating complete ticket evidence',()=>{
  const atLeastOne={...ticket,predicate:'gte' as const};
  const stage={...initial,obligations:[atLeastOne,held],checks:[scope,records],
    outcomes:{baseline:[complete(atLeastOne,'Supported in tested cases'),complete(held,'Supported in tested cases')],
      candidate:[complete(atLeastOne,'Supported in tested cases'),complete(held,'Refuted')]}};
  assert.equal(planCookedInvestigation(stage).next?.id,'held-credits');
  const stop=planCookedInvestigation({...stage,checks:[scope,records,terminal],
    outcomes:{baseline:[stage.outcomes.baseline[0]],candidate:[stage.outcomes.candidate[0]]}});
  assert.equal(stop.stop?.code,'insufficient-evidence');
  assert.equal(stop.next,undefined);
  assert.match(stop.stop?.reason ?? '',/terminal records leave reviewed obligations unresolved/);
});

test('conflict, cancellation and exhausted checks preserve the known outcome',()=>{
  const conflicted={...terminal,conflict:true};
  const conflict=planCookedInvestigation({...initial,checks:[scope,records,conflicted],
    outcomes:{baseline:[],candidate:[complete(ticket,'Refuted')]}});
  assert.equal(conflict.stop?.code,'conflict');
  assert.deepEqual(conflict.possibilities[1].possibleStatuses,['Refuted']);
  const gateConflict=planCookedInvestigation({...initial,checks:[{...scope,conflict:true},terminal],
    outcomes:{baseline:[],candidate:[complete(ticket,'Refuted')]}});
  assert.equal(gateConflict.stop?.code,'conflict');
  assert.deepEqual(gateConflict.possibilities[1].possibleStatuses,['Supported in tested cases','Refuted']);
  assert.equal(planCookedInvestigation({...initial,cancelled:true}).stop?.code,'cancelled');

  const failed={id:'ticket-records',available:false,summary:'Collector unavailable.'} as const;
  assert.equal(planCookedInvestigation({...initial,checks:[scope,failed]}).next?.id,'terminal-records');
  const denied=tools.filter(tool=>tool.id!=='terminal-records');
  const missing=planCookedInvestigation({...initial,checks:[scope,failed],tools:denied});
  assert.equal(missing.stop?.code,'evidence-unavailable');
  assert.match(missing.stop?.reason ?? '',/scope and completeness.*pickup tickets/);
});

test('opposing settled statuses stop instead of trusting the first outcome',()=>{
  const opposed=[complete(ticket,'Refuted'),complete(ticket,'Supported in tested cases')];
  for (const candidate of [opposed,[...opposed].reverse()]) {
    const plan=planCookedInvestigation({...initial,checks:[scope,terminal],
      outcomes:{baseline:[opposed[1]],candidate}});
    assert.equal(plan.stop?.code,'conflict');
    assert.deepEqual(plan.possibilities.map(item=>item.possibleStatuses),[
      ['Supported in tested cases'],['Supported in tested cases','Refuted']]);
  }
});

test('the planner preserves an affordable complete read and avoids paying its price for partial projections',()=>{
  const productionCosts=tools.map(tool=>tool.id==='terminal-records' ? {...tool,cost:4} : tool);
  const mixed={...initial,obligations:[ticket,held],tools:productionCosts};
  assert.equal(planCookedInvestigation({...mixed,remainingBudget:5}).next?.id,'retry-scope');
  assert.equal(planCookedInvestigation({...mixed,checks:[scope],remainingBudget:4}).next?.id,'terminal-records');
  assert.equal(planCookedInvestigation({...mixed,checks:[scope]}).next?.id,'terminal-records');

  const exactTicket={...mixed,obligations:[ticket],checks:[scope],remainingBudget:5};
  assert.equal(planCookedInvestigation(exactTicket).next?.id,'terminal-records');
  assert.equal(planCookedInvestigation({...exactTicket,checks:[scope,{...terminal,available:false}]}).next?.id,'ticket-records');
  assert.equal(planCookedInvestigation({...exactTicket,remainingBudget:6}).next?.id,'ticket-records');
  assert.equal(planCookedInvestigation({...exactTicket,remainingBudget:NaN}).stop?.code,'budget');
  assert.equal(planCookedInvestigation({...exactTicket,remainingBudget:0,
    tools:[{id:'ticket-records',cost:0}]}).next?.id,'ticket-records');
});

test('a held projection can refute held uniqueness when duplicate business identifiers are observed',()=>{
  const uniqueness:ReviewedObligation={...held,predicate:'unique',
    predicateSpec:{kind:'unique',businessIdentifier:'requestKey'}};
  const stage={...initial,obligations:[uniqueness],checks:[scope]};
  assert.equal(planCookedInvestigation(stage).next?.id,'held-credits');
  const duplicate={id:'held-credits',available:true,summary:'Distinct held records share a request key.'} as const;
  const refuted=complete(uniqueness,'Refuted');
  assert.equal(planCookedInvestigation({...stage,checks:[scope,duplicate],
    outcomes:{baseline:[refuted],candidate:[refuted]}}).stop?.code,'resolved');
});

test('an unsupported trigger or business identifier identifies the exact missing evidence',()=>{
  const conditional:ReviewedObligation={...ticket,predicate:'conditional',predicateSpec:{kind:'conditional',
    condition:'pickup-service-unavailable',then:{kind:'exists'}}};
  const uniqueness:ReviewedObligation={...ticket,id:'ticket-unique',predicate:'unique',
    predicateSpec:{kind:'unique',businessIdentifier:'deliveryId'}};
  const plan=planCookedInvestigation({...initial,obligations:[conditional,uniqueness]});
  assert.equal(plan.stop?.code,'insufficient-evidence');
  assert.match(plan.stop?.reason ?? '',/runtime evidence for the pickup-service-unavailable trigger/);
  assert.match(plan.stop?.reason ?? '',/records carrying deliveryId/);
  assert.equal(plan.next,undefined);
});

test('controlled cost comparison with fixed-order, cheapest-first, and run-all policies',()=>{
  const catalog=tools.map(tool=>tool.id==='terminal-records' ? {...tool,cost:4} : tool);
  const fixedOrder=['retry-scope','ticket-records','held-credits','ticket-existence','terminal-records'];
  const policies=['planner','fixed-order','cheapest-first','run-all'] as const;
  const cases=[
    {name:'existence witnesses',obligations:[{...ticket,predicate:'exists' as const}],budget:10,counts:[{ticket:1,held:1},{ticket:2,held:1}]},
    {name:'mixed exact',obligations:[ticket,held],budget:10,counts:[{ticket:1,held:0},{ticket:2,held:1}]},
    {name:'mixed exact tight budget',obligations:[ticket,held],budget:5,counts:[{ticket:1,held:0},{ticket:2,held:1}]},
    {name:'exact over limit',obligations:[ticket],budget:10,counts:[{ticket:2,held:1},{ticket:3,held:2}]},
    {name:'exact at limit',obligations:[ticket],budget:10,counts:[{ticket:1,held:1},{ticket:1,held:0}]}
  ];
  const measurements=cases.map(({name,obligations,budget,counts})=>{
    const permitted=catalog.filter(({id})=>id!=='held-credits' || obligations.some(obligation=>obligation.effect==='held'));
    const measure=(policy:typeof policies[number])=>{
      const checks:InvestigationCheckResult[]=[];
      let cost=0;
      const observe=(countsForSide:{ticket:number;held:number})=>obligations.map(obligation=>{
        const checked=(id:InvestigationTool['id'])=>checks.some(check=>check.id===id);
        const effect=obligation.effect==='ticket' ? 'ticket' : 'held';
        const count=countsForSide[effect];
        const completeRead=checked('terminal-records');
        const recordsRead=checked(effect==='ticket' ? 'ticket-records' : 'held-credits');
        const witness=effect==='ticket' && checked('ticket-existence') && count>0;
        if (!completeRead && !recordsRead && !witness) return complete(obligation,'Unresolved');
        const status=evaluateCount(obligation.predicate==='exists' ? 'exists' : 'eq',1,
          !completeRead && !recordsRead ? 1 : count,completeRead);
        return complete(obligation,status);
      });
      for (;;) {
        const outcomes={baseline:observe(counts[0]),candidate:observe(counts[1])};
        const settled=[...outcomes.baseline,...outcomes.candidate].filter(item=>item.status!=='Unresolved').length;
        const remaining=permitted.filter(tool=>!checks.some(check=>check.id===tool.id));
        const read=policy==='planner' ? planCookedInvestigation({
          obligations,outcomes,checks,tools:permitted,remainingBudget:budget-cost
        }).next : remaining.sort((a,b)=>policy==='fixed-order' ? fixedOrder.indexOf(a.id)-fixedOrder.indexOf(b.id) : a.cost-b.cost)[0];
        if (!read || read.cost>budget-cost || (policy!=='run-all' && settled===obligations.length*2)) {
          return `${cost}/${checks.length}/${settled}`;
        }
        cost+=read.cost;
        checks.push({id:read.id,available:true,summary:'Controlled scoped observation.'});
      }
    };
    return {name,...Object.fromEntries(policies.map(policy=>[policy,measure(policy)]))};
  });
  if (process.env.COOKED_PLANNER_BENCHMARK==='1') console.table(measurements);
  assert.deepEqual(measurements,[
    {name:'existence witnesses',planner:'2/2/2','fixed-order':'3/2/2','cheapest-first':'2/2/2','run-all':'8/4/2'},
    {name:'mixed exact',planner:'5/2/4','fixed-order':'10/5/4','cheapest-first':'10/5/4','run-all':'10/5/4'},
    {name:'mixed exact tight budget',planner:'5/2/4','fixed-order':'5/3/1','cheapest-first':'4/3/1','run-all':'4/3/1'},
    {name:'exact over limit',planner:'3/2/2','fixed-order':'3/2/2','cheapest-first':'4/3/2','run-all':'8/4/2'},
    {name:'exact at limit',planner:'7/3/2','fixed-order':'8/4/2','cheapest-first':'8/4/2','run-all':'8/4/2'}
  ]);
});
