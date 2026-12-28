type Ticket = {id:string;status:string;passId:string};
type Snapshot = {observedNs:string;tickets:Ticket[];held:number;used:number;requestRecorded:boolean;pass:{id:string}|null;
  bookingReceipts?:Record<string,{recorded:boolean;timestamp:number|null}>;
  statePayloadSha256?:string};
type Exchange = {status:number;receivedNs:string;body?:string};
type Phase = {phase:string;startedNs?:string;releasedNs?:string;delivery?:string;response?:Exchange;readback:Snapshot};
export type Arm = {arm:string;ownerSha256:string;requestSha256:string;actionSha256:string;requestBodySha256:string;
  secondRequestSha256?:string;secondRequestBodySha256?:string;before?:Snapshot;phases:Phase[]};
export type Capture = {variant:string;revision?:string;sourceDigest?:string;dependencyDigest?:string;configDigest:string;
  executedSourceHashes:Record<string,string>;node?:string;arms:Arm[]};
export const effects = ['ticket','held','used','receipt'] as const;
export type Effect = typeof effects[number];
export const adapter = 'cooked-sqlite-v1';
const store='src/lib/pickup-store.ts';
const absentFromHold = new Set(['Collected','Cancelled','Expired']);

export function witnesses(read:Snapshot,effect:Effect,request:string) {
  const ids=read.tickets.map(ticket=>ticket.id);
  if (new Set(ids).size!==ids.length || read.tickets.some(ticket=>ticket.passId!==read.pass?.id)) {
    throw new Error('Readback ticket identity or pass scope is inconsistent');
  }
  if (effect==='ticket') return ids;
  if (effect==='receipt') return read.bookingReceipts ?
    Object.keys(read.bookingReceipts).filter(key=>read.bookingReceipts?.[key].recorded).sort() : read.requestRecorded?[request]:[];
  const matching=read.tickets.filter(ticket=>effect==='held'?!absentFromHold.has(ticket.status):ticket.status==='Collected');
  if (matching.length!==read[effect]) throw new Error(effect+' derived count disagrees with ticket state');
  return matching.map(ticket=>ticket.id);
}

export function checkpointInput(capture:Capture,arm:Arm,phase:Phase,effect:Effect,count:number) {
  const {readback}=phase;
  const request=phase.phase==='new-key'?arm.secondRequestSha256:arm.requestSha256;
  if (!request) throw new Error('The checkpoint is missing a request identity');
  const records=witnesses(readback,effect,request).map(id=>({id}));
  const scope={application:'cooked',run:arm.arm+':'+phase.phase,revision:capture.variant,effect,request,
    owner:arm.ownerSha256,collector:adapter};
  const boundary=phase.response?.receivedNs ?? phase.releasedNs ?? readback.observedNs;
  if (BigInt(boundary)>BigInt(readback.observedNs)) throw new Error('Readback precedes the terminal boundary');
  return {schemaVersion:2,operation:'obligation',predicate:{kind:'eq',value:count},
    context:{...scope,boundary,cutoff:readback.observedNs,boundaryKind:'terminal'},
    observations:effect==='receipt'&&phase.phase==='new-key'&&!readback.bookingReceipts?[]:
      [{...scope,kind:'records',count:records.length,complete:true,terminal:true,observedAt:readback.observedNs,records}]};
}

export function buildReviewedRetry(authentic:Capture,mutant:Capture,name:string,available:boolean) {
  function side(capture:Capture) {
    const arm=capture.arms.find(item=>item.arm===name);
    if (!arm || arm.secondRequestSha256) throw new Error('No matching identical-retry evidence for '+name);
    const [first,retry]=arm.phases;
    if (!first?.response || !first.startedNs || !retry?.response || !retry.startedNs || retry.phase!=='same-key-retry')
      throw new Error('Two actual terminal HTTP attempts are required');
    const revision=capture.variant==='authentic'?'authentic-9016008':'seeded-mutant';
    const sourceDigest=capture.executedSourceHashes[store], configDigest=capture.configDigest;
    const coordinate={scenario:'saved',repetition:1};
    const item={...coordinate,logicalRequest:arm.requestSha256,cutoffNs:retry.readback.observedNs,
      payloadDigest:arm.actionSha256,attempts:2};
    const intent={owner:arm.ownerSha256,retryOwner:arm.ownerSha256,requestKey:arm.requestSha256,retryKey:arm.requestSha256,
      payloadDigest:arm.actionSha256,retryPayloadDigest:arm.actionSha256,firstNs:first.startedNs,retryNs:retry.startedNs};
    const reads=(['ticket','held'] as const).map(effect=>{
      const records=witnesses(retry.readback,effect,arm.requestSha256);
      return {effect,count:records.length,records,observedNs:retry.readback.observedNs,complete:true};
    });
    const lost=first.response.status===200 && Boolean(first.delivery?.startsWith('withheld'));
    return {side:{revision,sourceDigest,configDigest,adapter,cases:[item]},readback:{
      project:'cooked',action:'pickup',revision,sourceDigest,configDigest,...coordinate,logicalRequest:arm.requestSha256,
      cutoffNs:item.cutoffNs,completedNs:retry.response.receivedNs,terminalAttempts:[1,2],intent,
      conditions:{'saved-response-lost': lost ? 'established':'not-established'},reads}};
  }
  const left=side(authentic), right=side(mutant);
  if (left.side.cases[0].payloadDigest!==right.side.cases[0].payloadDigest) throw new Error('Business action differs across variants');
  const comparison={schemaVersion:1,project:'cooked',action:'pickup',policy:'build08c-isolated',
    baseline:left.side,candidate:right.side};
  const obligations=(['ticket','held'] as const).map(effect=>({id:'retry-'+effect,semanticVersion:'1',
    effect,unit:effect==='ticket'?'tickets':'credits',text:'Exactly one '+(effect==='ticket'?'pickup ticket':'active pass hold')+' after one identical retry',
    predicate:{kind:'eq',value:1}}));
  return {schemaVersion:2,operation:'reviewed-comparison',comparison,
    reviewed:{requiredCases:[{scenario:'saved',repetition:1}],retryWindowMs:60000,obligations},
    readbacks:available?[left.readback,right.readback]:[]};
}
