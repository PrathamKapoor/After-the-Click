// Build 36: runner-owned HTTP observation for an expressly approved disposable,
// already-running loopback application. No child output is interpreted here.
import { createHash } from 'node:crypto';

const MAX_BYTES = 64 * 1024;
const MAX_TIMEOUT = 10000;
const hash = value => createHash('sha256').update(value).digest('hex');
const own = (obj, key) => obj !== null && typeof obj === 'object' && Object.hasOwn(obj,key);
const safePart = part => /^[A-Za-z0-9_\-]{1,64}$/.test(part) && !['__proto__','constructor','prototype'].includes(part);
const pathParts = path => {
  if (typeof path !== 'string' || path.length > 256) throw new Error('Invalid HTTP observation field path');
  const parts=path.split('.');
  if(!parts.every(safePart)) throw new Error('Invalid HTTP observation field path');
  return parts;
};
const readField = (obj,path) => {
  for(const part of pathParts(path)) {
    if(!own(obj,part)) return undefined;
    obj=obj[part];
  }
  return obj;
};
const writeField = (obj,path,value) => {
  const parts=pathParts(path);
  for(const part of parts.slice(0,-1)) {
    if(!own(obj,part)) obj[part]={};
    if(obj[part]===null || typeof obj[part]!=='object' || Array.isArray(obj[part])) throw new Error('Invalid correlation destination');
    obj=obj[part];
  }
  const last=parts.at(-1);
  if(own(obj,last) && obj[last]!==value) throw new Error('Foreign correlation value in approved body');
  obj[last]=value;
};

export function validateHttpObservationConfig(config) {
  if(!config || config.kind!=='http-readback-v1') throw new Error('Missing approved HTTP observation configuration');
  // No hostnames, aliases, external addresses, userinfo, redirects or queries.
  // The port is mandatory to avoid inadvertently probing a default service.
  if(typeof config.baseUrl!=='string' || !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/?$/.test(config.baseUrl)) throw new Error('Approved HTTP target must be literal loopback with explicit port');
  const base=new URL(config.baseUrl);
  if(!base.port || Number(base.port)<1 || Number(base.port)>65535) throw new Error('Invalid loopback port');
  if(typeof config.endpoint!=='string' || !/^\/[A-Za-z0-9_\-/]{1,512}$/.test(config.endpoint) || config.endpoint.startsWith('//') || config.endpoint.includes('//')) throw new Error('Invalid approved endpoint');
  if(typeof config.operation!=='string' || !config.operation.trim() || config.operation.length>256) throw new Error('Invalid operation identity');
  if(typeof config.correlationKey!=='string' || !/^[A-Za-z0-9_:\-.]{1,128}$/.test(config.correlationKey)) throw new Error('Invalid correlation identity');
  const hasField=typeof config.correlationField==='string';
  const hasHeader=typeof config.correlationHeader==='string';
  if(hasField===hasHeader) throw new Error('Choose one approved request correlation binding');
  if(hasHeader && !['idempotency-key','x-correlation-id','x-request-id'].includes(config.correlationHeader.toLowerCase())) throw new Error('Unsupported correlation header');
  pathParts(config.outcomeIdField);
  if(config.responseCorrelationField!==undefined) pathParts(config.responseCorrelationField);
  const body=config.body??{};
  if(body===null || typeof body!=='object' || Array.isArray(body)) throw new Error('Approved request body must be an object');
  // Serialize then parse to reject non-JSON structures and avoid mutation.
  const encoded=JSON.stringify(body);
  if(typeof encoded!=='string' || Buffer.byteLength(encoded)>MAX_BYTES) throw new Error('Approved request body too large');
  const cloned=JSON.parse(encoded);
  if(hasField) writeField(cloned,config.correlationField,config.correlationKey);
  const requestBody=JSON.stringify(cloned);
  if(Buffer.byteLength(requestBody)>MAX_BYTES) throw new Error('Approved request body too large');
  let timeoutMs=config.timeoutMs??5000;
  if(!Number.isInteger(timeoutMs) || timeoutMs<1 || timeoutMs>MAX_TIMEOUT) throw new Error('HTTP timeout out of bounds');
  return {target:new URL(config.endpoint,base),requestBody,timeoutMs,
    headers:{'content-type':'application/json',...(hasHeader?{[config.correlationHeader.toLowerCase()]:config.correlationKey}:{})}};
}

async function boundedResponse(response, max=MAX_BYTES) {
  if(!response.body) throw new Error('Missing HTTP response body');
  const reader=response.body.getReader();
  const chunks=[];
  let bytes=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>max) throw new Error('HTTP response exceeds observation limit');
      chunks.push(Buffer.from(value));
    }
  } finally {
    // Cancellation should not override the observed validation error.
    await reader.cancel().catch(()=>{});
  }
  return Buffer.concat(chunks,bytes);
}

export async function observeHttpAttempts(config,{observeBoundary,isCancelled=()=>false}={}) {
  const {target,requestBody,timeoutMs,headers}=validateHttpObservationConfig(config);
  const scenario=config.scenario??'sequential-retry';
  if(!['normal-success','sequential-retry','double-click','concurrent-retries','response-loss','precommit-failure'].includes(scenario))throw new Error('Unsupported direct HTTP scenario');
  const fault=scenario==='response-loss'||scenario==='precommit-failure';
  if(fault&&typeof observeBoundary!=='function')throw new Error('Fault experiment requires independent boundary observation');
  if(scenario==='response-loss'&&config.faultAdapter!=='runner-withhold-after-commit-v1')throw new Error('Response-loss adapter not approved');
  if(scenario==='precommit-failure'&&config.faultAdapter!=='fixture-precommit-reject-v1')throw new Error('Precommit rejection adapter not approved');
  const observations=[];
  const one=async (attempt,precommit=false)=>{
    if(isCancelled())throw new Error('Cancelled before request dispatch');
    const dispatchedNs=process.hrtime.bigint();
    const response=await fetch(target,{method:'POST',headers:{...headers,...(precommit?{'x-atc-test-fault':'precommit-reject'}:{})},body:requestBody,redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
    const bytes=await boundedResponse(response);
    let outcomeId=null;
    if(precommit){
      if(response.status!==503)throw new Error('Approved fixture precommit rejection not observed');
    }else{
      if(response.status<200||response.status>=300)throw new Error('HTTP observation requires successful bounded responses');
      let parsed;
      try{parsed=JSON.parse(bytes.toString('utf8'));}catch{throw new Error('Malformed HTTP response JSON');}
      if(config.responseCorrelationField!==undefined&&readField(parsed,config.responseCorrelationField)!==config.correlationKey)throw new Error('Foreign HTTP response correlation identity');
      outcomeId=readField(parsed,config.outcomeIdField);
      if(typeof outcomeId!=='string'||!outcomeId.trim()||outcomeId.length>256||/[\u0000-\u001f\u007f]/.test(outcomeId))throw new Error('Missing or invalid HTTP outcome identity');
    }
    const observedNs=process.hrtime.bigint();
    return {observation:{attempt,status:response.status,outcomeId,correlationKey:config.correlationKey,operation:config.operation},meta:{attempt,status:response.status,requestDigest:hash(requestBody),responseDigest:hash(bytes),dispatchedNs:String(dispatchedNs),observedNs:String(observedNs)}};
  };
  let boundary=null;
  if(scenario==='normal-success')observations.push(await one(1));
  else if(fault){
    const first=await one(1,scenario==='precommit-failure');
    boundary=await observeBoundary();
    if(!boundary||!Array.isArray(boundary.collectors)||!boundary.collectors.length||!boundary.collectors.every(c=>Number.isInteger(c.rows)&&c.rows===(scenario==='response-loss'?1:0)))throw new Error('Independent fault boundary not established');
    if(scenario==='response-loss'){
      first.observation.callerVisibility='withheld-after-confirmed-commit';
      // response observed by intermediary but intentionally unavailable to caller.
      // Keep digest; do not establish caller-visible outcome equivalence.
      first.observation.outcomeId=null;
    }else first.observation.callerVisibility='injected-503';
    observations.push(first,await one(2));
  }else if(scenario==='sequential-retry'){observations.push(await one(1));observations.push(await one(2));}
  else{const count=scenario==='double-click'?2:3;const settled=await Promise.allSettled(Array.from({length:count},(_,i)=>one(i+1)));if(settled.some(r=>r.status!=='fulfilled'))throw new Error('Incomplete concurrent observations');observations.push(...settled.map(r=>r.value));}
  const attempts=observations.map(v=>v.observation),attemptsMeta=observations.map(v=>v.meta);
  const overlap=attemptsMeta.length>1&&BigInt(attemptsMeta[1].dispatchedNs)<BigInt(attemptsMeta[0].observedNs);
  if((scenario==='double-click'||scenario==='concurrent-retries')&&!overlap)throw new Error('Expected overlapping dispatch not observed');
  return {collectorProtocol:'http-readback-v1',correlationKey:config.correlationKey,operation:config.operation,attempts,attemptsMeta,scenario,dispatchOverlap:overlap,
    failureMechanism:fault?'injected '+config.faultAdapter:'none (direct approved requests; no native or injected fault)',...(boundary?{boundary}:{} )};
}
