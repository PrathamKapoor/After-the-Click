import {createHash,randomUUID} from 'node:crypto';
import type {WorkspaceDb} from './db.ts';
import {EXPIRED_LEASE_RESULT,type RunnerIdentity} from './execution.ts';
import {WorkspaceError,requireProjectMembership,appendAudit,type AuthenticatedRequest} from './workspace.ts';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const APPROVAL_TTL_MS=15*60*1000;
const text=(v:unknown)=>typeof v==='string'&&v.trim()!==''&&v.length<=256;
/** Fail closed when approval timestamps are missing or unparseable (NaN). */
const isApprovalExpired=(approvedAt:unknown):boolean=>{
 if(typeof approvedAt!=='string')return true;
 const approvedAtMs=Date.parse(approvedAt);
 return !Number.isFinite(approvedAtMs)||Date.now()>approvedAtMs+APPROVAL_TTL_MS;
};
/** Key-order-independent JSON serialization for scope equality comparisons. */
const canonicalJson=(value:unknown):string=>{
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 if(value&&typeof value==='object'){
  const obj=value as Record<string,unknown>;
  return '{'+Object.keys(obj).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(obj[k])).join(',')+'}';
 }
 return JSON.stringify(value)??'null';
};
const scopeMatchesJson=(scope:Scope,rawJson:string):boolean=>{
 try{return canonicalJson(scope)===canonicalJson(JSON.parse(rawJson));}catch{return false;}
};
type Scope={kind:'sqlite-readback-v1'|'postgres-readback-v1';collectorId:string;effectId:string;revisionDigest:string;operation:string;correlationKey:string;config:Record<string,unknown>};
async function recoverableCase(db:WorkspaceDb,projectId:string,invId:string){
 const inv=await db.selectFrom('investigations_ext').where('project_id','=',projectId).where('id','=',invId).selectAll().executeTakeFirst();
 if(!inv)throw new WorkspaceError('not-found','Investigation not found',404);
 if(inv.status!=='cancelled'){
   if(inv.status!=='complete'||inv.verdict!=='unresolved')throw new WorkspaceError('invalid-input','Reconciliation requires cancellation or a terminal, unresolved, verified expired attempt',400);
   // Never select a merely recent job, trust error text, or follow a modified
   // manifest. Only an original unique coordinator queue receipt can bind it.
   const steps=await db.selectFrom('investigation_steps').where('investigation_id','=',inv.id).where('kind','=','experiment').select(['job_id','detail']).limit(2).execute();
   if(steps.length!==1||!steps[0].job_id)throw new WorkspaceError('invalid-input','No unique original job receipt',400);
   let anchor;try{anchor=JSON.parse(steps[0].detail);}catch{/* no anchor */}
   const job=await db.selectFrom('execution_jobs').where('project_id','=',projectId).where('id','=',steps[0].job_id).selectAll().executeTakeFirst();
   if(!job||!job.leased_at||!job.runner_id||job.status!=='failed'||job.result!==EXPIRED_LEASE_RESULT||job.result_digest!==digest(EXPIRED_LEASE_RESULT)||
     anchor?.queued!==job.id||anchor?.manifestDigest!==job.manifest_digest||digest(job.manifest)!==job.manifest_digest||!text(anchor?.correlationKey))
     throw new WorkspaceError('invalid-input','Original verified expired attempt is unavailable or changed',400);
   return {inv,job,kind:'lease-expired' as const,correlation:anchor.correlationKey as string};
 }
 let checkpoint:Record<string,unknown>={};try{checkpoint=JSON.parse(inv.checkpoint??'{}')??{};}catch{/* malformed prior checkpoint cannot establish a job */}
 const job=typeof checkpoint.jobId==='string'?await db.selectFrom('execution_jobs').where('project_id','=',projectId).where('id','=',checkpoint.jobId).selectAll().executeTakeFirst():undefined;
 return {inv,job,kind:'cancelled' as const,correlation:null};
}
function scopesFor(job:{manifest:string;manifest_digest:string}|undefined):Scope[]{
 if(!job||digest(job.manifest)!==job.manifest_digest)return [];
 let manifest:any;try{manifest=JSON.parse(job.manifest);}catch{return [];}
 if(!manifest||typeof manifest.revisionDigest!=='string'||! /^[a-f0-9]{64}$/.test(manifest.revisionDigest)||!Array.isArray(manifest.steps))return [];
 const scopes:Scope[]=[];
 for(const step of manifest.steps)for(const d of Array.isArray(step?.producesEvidence)?step.producesEvidence:[]){
   if(!d||!['sqlite','postgres'].includes(d.collector)||!text(d.effectId))continue;
   try{
     const config=JSON.parse(d.uri);
     if(!config||config.kind!==(d.collector==='sqlite'?'sqlite-readback-v1':'postgres-readback-v1')||!text(config.operation)||!text(config.correlationKey)||! /^[a-f0-9]{64}$/.test(config.scriptSha256??''))continue;
     const collectorId=config.collectorId??d.collector;
     if(!text(collectorId))continue;
     // Relative SQLite scratch may already be gone; never resurrect it or
     // substitute an arbitrary path. The operator can use a persistent explicit
     // disposable absolute path or a reviewed local PG collector.
     if(config.kind==='sqlite-readback-v1'&&!(typeof config.file==='string'&&(/^(?:\/|[A-Za-z]:[\\/])/.test(config.file))))continue;
     scopes.push({kind:config.kind,collectorId,effectId:d.effectId,revisionDigest:manifest.revisionDigest,operation:config.operation,correlationKey:config.correlationKey,config});
   }catch{/* unavailable declaration */}
 }
 return scopes;
}
function readReceipt(row:{status:string;receipt_json:string|null;receipt_digest:string|null;scope_json:string;scope_digest:string;collector_id:string;observed_at:string|null}) {
 if(!row.receipt_json&&!row.receipt_digest&&row.status==='approved')return {receipt:null,receiptIntegrity:'not-present' as const};
 try{
  if(!row.receipt_json||!row.receipt_digest||digest(row.receipt_json)!==row.receipt_digest||digest(row.scope_json)!==row.scope_digest)throw Error();
  const receipt=JSON.parse(row.receipt_json),scope=JSON.parse(row.scope_json);
  if(!receipt||!scope||receipt.status!==row.status||receipt.scopeDigest!==row.scope_digest||receipt.collectorId!==row.collector_id||receipt.collectorId!==scope.collectorId||
   receipt.effectId!==scope.effectId||receipt.revisionDigest!==scope.revisionDigest||receipt.operation!==scope.operation||receipt.correlationKey!==scope.correlationKey||
   receipt.observedAt!==row.observed_at||receipt.rollbackGuaranteed!==false||!Array.isArray(receipt.recordIds))throw Error();
  if(row.status==='observed'&&(receipt.collectorProtocol!==scope.kind||receipt.rowCount!==receipt.recordIds.length||receipt.recordIds.some((v:unknown)=>!text(v))||new Set(receipt.recordIds).size!==receipt.recordIds.length))throw Error();
  if(row.status==='unavailable'&&(receipt.rowCount!==null||receipt.recordIds.length!==0))throw Error();
  return {receipt,receiptIntegrity:'verified' as const};
 }catch{return {receipt:null,receiptIntegrity:'invalid' as const};}
}
export async function getCancellationReceipt(db:WorkspaceDb,actor:AuthenticatedRequest,projectId:string,invId:string){
 await requireProjectMembership(db,actor.user.id,projectId);
 const {inv,job,kind,correlation}=await recoverableCase(db,projectId,invId);
 const reconciliations=await db.selectFrom('cancellation_reconciliations').where('project_id','=',projectId).where('investigation_id','=',invId).select(['id','collector_id','status','approved_at','observed_at','receipt_json','receipt_digest','scope_json','scope_digest','job_id','runner_id']).orderBy('approved_at','desc').limit(100).execute();
 const currentScopes=scopesFor(job).filter(s=>!correlation||s.correlationKey===correlation);
 const records=reconciliations.map(r=>{
   const parsed=readReceipt(r);
   const scoped=!!job&&r.job_id===job.id&&r.runner_id===job.runner_id&&currentScopes.some(scope=>scopeMatchesJson(scope,r.scope_json));
   return {id:r.id,collectorId:r.collector_id,status:r.status,approvedAt:r.approved_at,observedAt:r.observed_at,receiptDigest:r.receipt_digest,
     ...(parsed.receiptIntegrity==='verified'&&!scoped?{receipt:null,receiptIntegrity:'scope-unavailable' as const}:parsed)};
 });
 // A completed/historic cancellation cannot claim rollback, cleanup or
 // process termination merely from control-plane state.
 return {version:1,investigationId:inv.id,status:kind,cancelRequested:kind==='cancelled',executionStopped:job&&!job.leased_at?'not-started':'unknown',
   evidencePublicationStopped:true,durableTargetEffect:records.some(r=>r.status==='observed'&&r.receiptIntegrity==='verified'&&r.receipt?.rowCount>0)?'observed':'unknown',
   cleanup:'unknown',compensation:'unavailable',rollbackGuaranteed:false,
   availableCollectors:job?.runner_id?currentScopes.map(s=>({collectorId:s.collectorId,kind:s.kind,effectId:s.effectId})):[],
   reconciliations:records};
}
export async function approveCancellationReconciliation(db:WorkspaceDb,actor:AuthenticatedRequest,projectId:string,invId:string,input:unknown){
 const member=await requireProjectMembership(db,actor.user.id,projectId);
 if(!['owner','editor'].includes(member.role))throw new WorkspaceError('forbidden','Only owner/editor may approve reconciliation',403);
 const body=input as Record<string,unknown>;
 if(!body||body.consent!==true||!text(body.collectorId))throw new WorkspaceError('invalid-input','Explicit read-only reconciliation consent and collector ID required',400);
 return db.transaction().execute(async trx=>{
  const {job,kind,correlation}=await recoverableCase(trx,projectId,invId);
  if(!job?.runner_id||!job.leased_at)throw new WorkspaceError('invalid-input','No previously assigned runner available',400);
  const scopes=scopesFor(job).filter(s=>s.collectorId===body.collectorId&&(!correlation||s.correlationKey===correlation));
  if(scopes.length!==1)throw new WorkspaceError('invalid-input','No unique persistent reviewed collector available',400);
  const existingApproved=await trx.selectFrom('cancellation_reconciliations')
    .where('project_id','=',projectId).where('investigation_id','=',invId)
    .where('job_id','=',job.id).where('collector_id','=',scopes[0].collectorId)
    .where('status','=','approved').select(['id','approved_at']).execute();
  if(existingApproved.some(r=>!isApprovalExpired(r.approved_at))){
    throw new WorkspaceError('conflict','An active reconciliation approval already exists for this collector',409);
  }
  const scopeJson=JSON.stringify(scopes[0]),now=new Date().toISOString(),id='recon-'+randomUUID();
  await trx.insertInto('cancellation_reconciliations').values({id,project_id:projectId,investigation_id:invId,job_id:job.id,runner_id:job.runner_id,collector_id:scopes[0].collectorId,scope_json:scopeJson,scope_digest:digest(scopeJson),status:'approved',approved_by:actor.user.id,approved_at:now,receipt_json:null,receipt_digest:null,observed_at:null}).execute();
  await appendAudit(trx,member.workspaceId,actor.user.id,kind==='cancelled'?'cancellation.reconciliation.approved':'expiry.reconciliation.approved',id,JSON.stringify({investigationId:invId,collectorId:scopes[0].collectorId}));
  return {id,status:'approved',runnerId:job.runner_id,scopeDigest:digest(scopeJson),expiresAt:new Date(Date.parse(now)+APPROVAL_TTL_MS).toISOString()};
 });
}
async function readRequest(db:WorkspaceDb,identity:RunnerIdentity,id:string){
 const row=await db.selectFrom('cancellation_reconciliations').where('id','=',id).where('project_id','=',identity.projectId).where('runner_id','=',identity.runnerId).selectAll().executeTakeFirst();
 if(!row)throw new WorkspaceError('not-found','Reconciliation not found',404);
 if(digest(row.scope_json)!==row.scope_digest)throw new WorkspaceError('invalid-input','Reconciliation scope integrity failed',400);
 const {job,correlation}=await recoverableCase(db,row.project_id,row.investigation_id);
 if(!job||job.id!==row.job_id||job.runner_id!==row.runner_id||!scopesFor(job).some(s=>(!correlation||s.correlationKey===correlation)&&scopeMatchesJson(s,row.scope_json)))throw new WorkspaceError('invalid-input','Original approved collector scope unavailable or changed',400);
 return row;
}
export async function getApprovedReconciliation(db:WorkspaceDb,identity:RunnerIdentity,id:string){
 const row=await readRequest(db,identity,id);
 if(row.status!=='approved')throw new WorkspaceError('invalid-input','Reconciliation is terminal',400);
 if(isApprovalExpired(row.approved_at))throw new WorkspaceError('invalid-input','Reconciliation approval expired',400);
 return {id,status:row.status,scopeDigest:row.scope_digest,scope:JSON.parse(row.scope_json),approvedAt:row.approved_at};
}
export async function recordCancellationReconciliation(db:WorkspaceDb,identity:RunnerIdentity,id:string,input:unknown){
 const row=await readRequest(db,identity,id);
 if(row.status!=='approved')return {accepted:false,receiptDigest:null};
 if(isApprovalExpired(row.approved_at))throw new WorkspaceError('invalid-input','Reconciliation approval expired',400);
 const body=input as Record<string,unknown>;
 if(!body||body.scopeDigest!==row.scope_digest||!['observed','unavailable'].includes(String(body.status)))throw new WorkspaceError('invalid-input','Exact scope digest and receipt status required',400);
 const time=typeof body.observedAt==='string'?Date.parse(body.observedAt):NaN;
 const approvedAtMs=Date.parse(row.approved_at);
 if(!Number.isFinite(time)||!Number.isFinite(approvedAtMs)||time<approvedAtMs||time>Date.now()+5000)throw new WorkspaceError('invalid-input','Reconciliation timestamp outside approval window',400);
 const scope=JSON.parse(row.scope_json) as Scope;
 const result:{status:string;rowCount:number|null;recordIds:string[];operation:string;correlationKey:string;effectId:string;revisionDigest:string;collectorId:string;collectorProtocol:string;scopeDigest:string;observedAt:string;rollbackGuaranteed:false;executionStopped:'unknown';cleanup:'unknown';compensation:'unavailable'}={status:String(body.status),rowCount:null,recordIds:[],operation:scope.operation,correlationKey:scope.correlationKey,effectId:scope.effectId,revisionDigest:scope.revisionDigest,collectorId:scope.collectorId,collectorProtocol:scope.kind,scopeDigest:row.scope_digest,observedAt:new Date(time).toISOString(),rollbackGuaranteed:false,executionStopped:'unknown',cleanup:'unknown',compensation:'unavailable'};
 if(body.status==='observed'){
  if(body.collectorProtocol!==scope.kind)throw new WorkspaceError('invalid-input','Independent collector protocol mismatch',400);
  if(!Array.isArray(body.recordIds)||body.recordIds.length>10000||body.recordIds.some(v=>!text(v))||new Set(body.recordIds).size!==body.recordIds.length)throw new WorkspaceError('invalid-input','Scoped distinct record IDs required',400);
  result.recordIds=[...body.recordIds].sort();result.rowCount=result.recordIds.length;
 }
 const receipt=JSON.stringify(result),status=body.status as 'observed'|'unavailable';
 const changed=await db.updateTable('cancellation_reconciliations').set({status,receipt_json:receipt,receipt_digest:digest(receipt),observed_at:result.observedAt}).where('id','=',id).where('status','=','approved').executeTakeFirst();
 return {accepted:changed.numUpdatedRows===1n,receiptDigest:changed.numUpdatedRows===1n?digest(receipt):null};
}
