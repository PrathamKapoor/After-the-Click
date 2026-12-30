// Separate explicitly approved read-only action; never launches the original
// application and never publishes a completed investigation or compensation.
import {createHash} from 'node:crypto';
import {realpathSync,statSync} from 'node:fs';
import {dirname,isAbsolute,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {scopedRead} from './independent-sqlite.mjs';
import {scopedPostgresRead} from './independent-postgres.mjs';

export function executeApprovedReconciliation(request,{env=process.env}={}){
 const scope=request?.scope;
 const hash=scope?createHash('sha256').update(JSON.stringify(scope)).digest('hex'):null;
 if(request?.status!=='approved'||!scope||hash!==request.scopeDigest)throw new Error('Unapproved or changed reconciliation scope');
 const config=scope.config;
 if(!config||config.kind!==scope.kind||config.operation!==scope.operation||config.correlationKey!==scope.correlationKey||(config.collectorId??(scope.kind==='sqlite-readback-v1'?'sqlite':'postgres'))!==scope.collectorId)throw new Error('Inconsistent reconciliation config');
 let rows;
 try{
   if(scope.kind==='sqlite-readback-v1'){
     const approved=JSON.parse(env.ATC_ALLOWED_RECONCILIATION_SQLITE_PATHS??'[]');
     if(!Array.isArray(approved)||!isAbsolute(config.file)||!approved.includes(config.file)||realpathSync(config.file)!==resolve(config.file)||!statSync(config.file).isFile())throw new Error('Persistent SQLite path not operator-approved');
     rows=scopedRead(config,dirname(config.file));
   }else if(scope.kind==='postgres-readback-v1')rows=scopedPostgresRead(config,{env});
   else throw new Error('Unsupported reconciliation collector');
   return {scopeDigest:hash,status:'observed',collectorProtocol:scope.kind,observedAt:new Date().toISOString(),recordIds:rows.map(x=>x.id)};
 }catch{return {scopeDigest:hash,status:'unavailable',observedAt:new Date().toISOString()};}
}

async function main(){
 const rid=process.argv[2],control=process.env.ATC_CONTROL_PLANE,token=process.env.ATC_RUNNER_TOKEN;
 if(process.argv.length!==3||!/^recon-[a-f0-9-]{36}$/.test(rid??'')||!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(control??'')||!token){console.error('Explicit reconciliation ID and local control plane/runner token required');process.exitCode=2;return;}
 const call=async(path,method='GET',body)=>{
  const response=await fetch(control+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('Reconciliation endpoint refused: '+response.status);
  const text=await response.text();if(text.length>128*1024)throw new Error('Reconciliation response exceeds bound');return JSON.parse(text);
 };
 try{
  const base='/api/runner/reconciliations/'+rid;
  const approved=await call(base);
  const receipt=executeApprovedReconciliation(approved);
  const result=await call(base+'/receipt','POST',receipt);
  console.log(JSON.stringify({status:result.accepted===true?receipt.status:'terminal-or-refused',receiptDigest:result.receiptDigest??null,rollbackGuaranteed:false}));
  process.exitCode=result.accepted===true&&receipt.status==='observed'?0:2;
 }catch{console.error('Reconciliation not completed; no original investigation state changed.');process.exitCode=2;}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await main();
