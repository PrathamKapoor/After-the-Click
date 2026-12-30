import {createHash,randomUUID} from 'node:crypto';
import type {WorkspaceDb} from './db.ts';
import type {RunnerIdentity} from './execution.ts';
import {WorkspaceError,requireProjectMembership,appendAudit,type AuthenticatedRequest} from './workspace.ts';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const APPROVAL_TTL_MS=15*60*1000;
const text=(v:unknown)=>typeof v==='string'&&v.trim()!==''&&v.length<=256;
type Scope={kind:'sqlite-readback-v1'|'postgres-readback-v1';collectorId:string;effectId:string;revisionDigest:string;operation:string;correlationKey:string;config:Record<string,unknown>};
async function cancelledCase(db:WorkspaceDb,projectId:string,invId:string){
 const inv=await db.selectFrom('investigations_ext').where('project_id','=',projectId).where('id','=',invId).selectAll().executeTakeFirst();
 if(!inv)throw new WorkspaceError('not-found','Investigation not found',404);
 if(inv.status!=='cancelled')throw new WorkspaceError('invalid-input','Reconciliation is only for cancelled investigations',400);
 const checkpoint=JSON.parse(inv.checkpoint??'{}');
 const job=typeof checkpoint.jobId==='string'?await db.selectFrom('execution_jobs').where('project_id','=',projectId).where('id','=',checkpoint.jobId).selectAll().executeTakeFirst():undefined;
 return {inv,job};
}
function scopesFor(job:{manifest:string;manifest_digest:string}|undefined):Scope[]{
 if(!job||digest(job.manifest)!==job.manifest_digest)return [];
 const manifest=JSON.parse(job.manifest);
 const scopes:Scope[]=[];
 for(const step of manifest.steps??[])for(const d of step.producesEvidence??[]){
   if(!['sqlite','postgres'].includes(d.collector)||!text(d.effectId))continue;
   try{
     const config=JSON.parse(d.uri);
     if(!['sqlite-readback-v1','postgres-readback-v1'].includes(config.kind)||!text(config.operation)||!text(config.correlationKey))continue;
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
export async function getCancellationReceipt(db:WorkspaceDb,actor:AuthenticatedRequest,projectId:string,invId:string){
 await requireProjectMembership(db,actor.user.id,projectId);
 const {inv,job}=await cancelledCase(db,projectId,invId);
 const reconciliations=await db.selectFrom('cancellation_reconciliations').where('project_id','=',projectId).where('investigation_id','=',invId).select(['id','collector_id','status','approved_at','observed_at','receipt_json','receipt_digest']).orderBy('approved_at','desc').limit(100).execute();
 // A completed/historic cancellation cannot claim rollback, cleanup or
 // process termination merely from control-plane state.
 return {version:1,investigationId:inv.id,status:'cancelled',cancelRequested:true,executionStopped:job&&!job.leased_at?'not-started':'unknown',
   evidencePublicationStopped:true,durableTargetEffect:reconciliations.some(r=>r.status==='observed'&&JSON.parse(r.receipt_json??'{}').rowCount>0)?'observed':'unknown',
   cleanup:'unknown',compensation:'unavailable',rollbackGuaranteed:false,
   availableCollectors:job?.runner_id?scopesFor(job).map(s=>({collectorId:s.collectorId,kind:s.kind,effectId:s.effectId})):[],
   reconciliations:reconciliations.map(r=>({id:r.id,collectorId:r.collector_id,status:r.status,approvedAt:r.approved_at,observedAt:r.observed_at,receipt:r.receipt_json?JSON.parse(r.receipt_json):null,receiptDigest:r.receipt_digest}))};
}
export async function approveCancellationReconciliation(db:WorkspaceDb,actor:AuthenticatedRequest,projectId:string,invId:string,input:unknown){
 const member=await requireProjectMembership(db,actor.user.id,projectId);
 if(!['owner','editor'].includes(member.role))throw new WorkspaceError('forbidden','Only owner/editor may approve reconciliation',403);
 const body=input as Record<string,unknown>;
 if(!body||body.consent!==true||!text(body.collectorId))throw new WorkspaceError('invalid-input','Explicit read-only reconciliation consent and collector ID required',400);
 return db.transaction().execute(async trx=>{
  const {job}=await cancelledCase(trx,projectId,invId);
  if(!job?.runner_id||!job.leased_at)throw new WorkspaceError('invalid-input','No previously assigned runner available',400);
  const scopes=scopesFor(job).filter(s=>s.collectorId===body.collectorId);
  if(scopes.length!==1)throw new WorkspaceError('invalid-input','No unique persistent reviewed collector available',400);
  const scopeJson=JSON.stringify(scopes[0]),now=new Date().toISOString(),id='recon-'+randomUUID();
  await trx.insertInto('cancellation_reconciliations').values({id,project_id:projectId,investigation_id:invId,job_id:job.id,runner_id:job.runner_id,collector_id:scopes[0].collectorId,scope_json:scopeJson,scope_digest:digest(scopeJson),status:'approved',approved_by:actor.user.id,approved_at:now,receipt_json:null,receipt_digest:null,observed_at:null}).execute();
  await appendAudit(trx,member.workspaceId,actor.user.id,'cancellation.reconciliation.approved',id,JSON.stringify({investigationId:invId,collectorId:scopes[0].collectorId}));
  return {id,status:'approved',runnerId:job.runner_id,scopeDigest:digest(scopeJson),expiresAt:new Date(Date.parse(now)+APPROVAL_TTL_MS).toISOString()};
 });
}
async function readRequest(db:WorkspaceDb,identity:RunnerIdentity,id:string){
 const row=await db.selectFrom('cancellation_reconciliations').where('id','=',id).where('project_id','=',identity.projectId).where('runner_id','=',identity.runnerId).selectAll().executeTakeFirst();
 if(!row)throw new WorkspaceError('not-found','Reconciliation not found',404);
 if(digest(row.scope_json)!==row.scope_digest)throw new WorkspaceError('invalid-input','Reconciliation scope integrity failed',400);
 return row;
}
export async function getApprovedReconciliation(db:WorkspaceDb,identity:RunnerIdentity,id:string){
 const row=await readRequest(db,identity,id);
 if(row.status!=='approved')throw new WorkspaceError('invalid-input','Reconciliation is terminal',400);
 if(Date.now()>Date.parse(row.approved_at)+APPROVAL_TTL_MS)throw new WorkspaceError('invalid-input','Reconciliation approval expired',400);
 return {id,status:row.status,scopeDigest:row.scope_digest,scope:JSON.parse(row.scope_json),approvedAt:row.approved_at};
}
export async function recordCancellationReconciliation(db:WorkspaceDb,identity:RunnerIdentity,id:string,input:unknown){
 const row=await readRequest(db,identity,id);
 if(row.status!=='approved')return {accepted:false,receiptDigest:null};
 if(Date.now()>Date.parse(row.approved_at)+APPROVAL_TTL_MS)throw new WorkspaceError('invalid-input','Reconciliation approval expired',400);
 const body=input as Record<string,unknown>;
 if(!body||body.scopeDigest!==row.scope_digest||!['observed','unavailable'].includes(String(body.status)))throw new WorkspaceError('invalid-input','Exact scope digest and receipt status required',400);
 const time=typeof body.observedAt==='string'?Date.parse(body.observedAt):NaN;
 if(!Number.isFinite(time)||time<Date.parse(row.approved_at)||time>Date.now()+5000)throw new WorkspaceError('invalid-input','Reconciliation timestamp outside approval window',400);
 const scope=JSON.parse(row.scope_json) as Scope;
 const result:{status:string;rowCount:number|null;recordIds:string[];operation:string;correlationKey:string;effectId:string;revisionDigest:string;collectorId:string;scopeDigest:string;observedAt:string;rollbackGuaranteed:false;executionStopped:'unknown';cleanup:'unknown';compensation:'unavailable'}={status:String(body.status),rowCount:null,recordIds:[],operation:scope.operation,correlationKey:scope.correlationKey,effectId:scope.effectId,revisionDigest:scope.revisionDigest,collectorId:scope.collectorId,scopeDigest:row.scope_digest,observedAt:new Date(time).toISOString(),rollbackGuaranteed:false,executionStopped:'unknown',cleanup:'unknown',compensation:'unavailable'};
 if(body.status==='observed'){
  if(!Array.isArray(body.recordIds)||body.recordIds.length>10000||body.recordIds.some(v=>!text(v))||new Set(body.recordIds).size!==body.recordIds.length)throw new WorkspaceError('invalid-input','Scoped distinct record IDs required',400);
  result.recordIds=[...body.recordIds].sort();result.rowCount=result.recordIds.length;
 }
 const receipt=JSON.stringify(result),status=body.status as 'observed'|'unavailable';
 const changed=await db.updateTable('cancellation_reconciliations').set({status,receipt_json:receipt,receipt_digest:digest(receipt),observed_at:result.observedAt}).where('id','=',id).where('status','=','approved').executeTakeFirst();
 return {accepted:changed.numUpdatedRows===1n,receiptDigest:changed.numUpdatedRows===1n?digest(receipt):null};
}
