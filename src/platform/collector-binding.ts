/** Explicit approved readback configuration. Legacy collector names are labels,
 * not authority to query a database. Never infer a file or query from stdout. */
export interface SqliteReadback {
  kind: 'sqlite-readback-v1';
  file: string;
  table: string;
  idColumn: string;
  correlationColumn: string;
  correlationKey: string;
  operation: string;
  scriptSha256: string;
  fresh: boolean;
  fixedScope?: {column:string;value:string};
  jsonState?: { key: string; keyColumn: string; payloadColumn: string; array: string; hashedCorrelation: boolean };
}
const identifier = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(x);
export function approvedReadback(raw: string, correlationKey: string, operation: string): SqliteReadback | undefined {
  try {
    const value = JSON.parse(raw);
    const s = value?.sqlite;
    if (value?.version !== 1 || !s || typeof s.file !== 'string' || s.file.length > 512 || !s.file.trim() ||
        !identifier(s.table) || !identifier(s.idColumn) || !identifier(s.correlationColumn) ||
        typeof value.scriptSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.scriptSha256)) return undefined;
    const fixed = s.fixedScope;
    if (fixed !== undefined && (!fixed || !identifier(fixed.column) || typeof fixed.value !== 'string' || fixed.value.length > 256)) return undefined;
    const json = s.jsonState;
    if (json !== undefined && (!json || typeof json.key !== 'string' || json.key.length > 128 || !identifier(json.keyColumn) || !identifier(json.payloadColumn) || !identifier(json.array) || typeof json.hashedCorrelation !== 'boolean')) return undefined;
    return {kind:'sqlite-readback-v1',file:s.file,table:s.table,idColumn:s.idColumn,correlationColumn:s.correlationColumn,
      correlationKey,operation,scriptSha256:value.scriptSha256,fresh:s.fresh === true,...(fixed ? {fixedScope:fixed} : {}),...(json ? {jsonState:json} : {})};
  } catch { return undefined; }
}

export interface HttpReadback {
  kind:'http-readback-v1';
  baseUrl:string;
  endpoint:string;
  operation:string;
  correlationKey:string;
  correlationField?:string;
  correlationHeader?:string;
  responseCorrelationField?:string;
  outcomeIdField:string;
  body:Record<string,unknown>;
  timeoutMs:number;
}
export function approvedHttp(raw:string,endpointsRaw:string,correlationKey:string,operation:string):HttpReadback|undefined {
  try {
    const value=JSON.parse(raw);
    const h=value?.http;
    const fieldPath=(x:unknown):x is string=>typeof x==='string' && x.length<=256 && x.split('.').every(part=>/^[A-Za-z0-9_-]{1,64}$/.test(part)&&!['__proto__','constructor','prototype'].includes(part));
    const correlationField=fieldPath(h?.correlationField) ? h.correlationField : undefined;
    const correlationHeader=typeof h?.correlationHeader==='string' && ['idempotency-key','x-correlation-id','x-request-id'].includes(h.correlationHeader.toLowerCase()) ? h.correlationHeader.toLowerCase() : undefined;
    if(value?.version!==1 || !h || typeof h.baseUrl!=='string' || typeof h.endpoint!=='string' ||
       Boolean(correlationField)===Boolean(correlationHeader) || !fieldPath(h.outcomeIdField) || (h.responseCorrelationField!==undefined && !fieldPath(h.responseCorrelationField)) || !h.body || Array.isArray(h.body) || typeof h.body!=='object')return undefined;
    const u=new URL(h.baseUrl);
    if(u.protocol!=='http:' || u.hostname!=='127.0.0.1' || u.pathname!=='/' || u.search || u.hash || u.username || u.password || !u.port)return undefined;
    if(!/^\/[A-Za-z0-9_/-]{1,200}$/.test(h.endpoint) || h.endpoint.startsWith('//') || h.endpoint.includes('//'))return undefined;
    const endpoints=JSON.parse(endpointsRaw);
    if(!Array.isArray(endpoints) || !endpoints.includes('POST '+h.endpoint))return undefined;
    const bodyBytes=Buffer.byteLength(JSON.stringify(h.body));
    if(bodyBytes>16384 || !Number.isFinite(h.timeoutMs) || h.timeoutMs<100 || h.timeoutMs>10000)return undefined;
    return {kind:'http-readback-v1',baseUrl:u.origin,endpoint:h.endpoint,operation,correlationKey,...(correlationField?{correlationField}:{correlationHeader}),...(h.responseCorrelationField?{responseCorrelationField:h.responseCorrelationField}:{}),outcomeIdField:h.outcomeIdField,body:h.body,timeoutMs:h.timeoutMs};
  }catch{return undefined;}
}
