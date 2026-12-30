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

export async function observeHttpAttempts(config) {
  const {target,requestBody,timeoutMs,headers}=validateHttpObservationConfig(config);
  const attempts=[],attemptsMeta=[];
  // Exactly two sequential POSTs, with no automatic retries or redirect hops.
  for(const attempt of [1,2]) {
    const response=await fetch(target,{method:'POST',headers,body:requestBody,redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
    if(response.status<200 || response.status>=300) {
      await response.body?.cancel().catch(()=>{});
      throw new Error('HTTP observation requires successful bounded responses');
    }
    const bytes=await boundedResponse(response);
    let parsed;
    try { parsed=JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Malformed HTTP response JSON'); }
    if(config.responseCorrelationField!==undefined && readField(parsed,config.responseCorrelationField)!==config.correlationKey) throw new Error('Foreign HTTP response correlation identity');
    const outcomeId=readField(parsed,config.outcomeIdField);
    if(typeof outcomeId!=='string' || !outcomeId.trim() || outcomeId.length>256 || /[\u0000-\u001f\u007f]/.test(outcomeId)) throw new Error('Missing or invalid HTTP outcome identity');
    attempts.push({attempt,status:response.status,outcomeId,correlationKey:config.correlationKey,operation:config.operation});
    // Keep no raw response or body; the digest is an observation receipt, not
    // proof of the server's truthfulness or of database durability.
    attemptsMeta.push({attempt,status:response.status,requestDigest:hash(requestBody),responseDigest:hash(bytes)});
  }
  return {collectorProtocol:'http-readback-v1',correlationKey:config.correlationKey,operation:config.operation,attempts,attemptsMeta};
}
