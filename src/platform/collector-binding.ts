/** Explicit approved readback configuration. Legacy collector names are labels,
 * not authority to query a database. Never infer a file or query from stdout. */
export interface SqliteReadback {
  kind: 'sqlite-readback-v1';
  collectorId?:string;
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

export interface PostgresReadback {
  kind:'postgres-readback-v1';collectorId:string;host:'127.0.0.1';port:number;
  database:string;user:string;schema:string;table:string;idColumn:string;correlationColumn:string;
  correlationKey:string;operation:string;scriptSha256:string;stateColumn?:string;
}
export type IndependentReadback=SqliteReadback|PostgresReadback;
/** Independent readback declarations share the exact reviewed effect and
 * operation but retain distinct collector identities and observation receipts. */
export function approvedReadbacks(raw:string, correlationKey:string,operation:string):IndependentReadback[] {
  try {
    const value=JSON.parse(raw);
    if(value?.readbacks===undefined){
      const single=approvedReadback(raw,correlationKey,operation);
      return single?[single]:[];
    }
    if(value.version!==1||value.sqlite!==undefined||!Array.isArray(value.readbacks)||value.readbacks.length>5)return [];
    const ids=new Set<string>(), configs:IndependentReadback[]=[];
    for(const entry of value.readbacks) {
      if(!entry||!['sqlite','postgres'].includes(entry.kind)||!identifier(entry.id)||ids.has(entry.id))return [];
      ids.add(entry.id);
      if(entry.kind==='postgres'){
        if(entry.host!=='127.0.0.1'||!Number.isInteger(entry.port)||entry.port<1024||entry.port>65535||
          ![entry.database,entry.user,entry.schema,entry.table,entry.idColumn,entry.correlationColumn].every(identifier)||
          (entry.stateColumn!==undefined&&!identifier(entry.stateColumn))||typeof value.scriptSha256!=='string'||! /^[a-f0-9]{64}$/.test(value.scriptSha256))return [];
        configs.push({kind:'postgres-readback-v1',collectorId:entry.id,host:'127.0.0.1',port:entry.port,database:entry.database,user:entry.user,schema:entry.schema,table:entry.table,idColumn:entry.idColumn,correlationColumn:entry.correlationColumn,correlationKey,operation,scriptSha256:value.scriptSha256,...(entry.stateColumn?{stateColumn:entry.stateColumn}:{})});
        continue;
      }
      const parsed=approvedReadback(JSON.stringify({version:1,scriptSha256:value.scriptSha256,sqlite:entry}),correlationKey,operation);
      if(!parsed)return [];
      configs.push({...parsed,collectorId:entry.id});
    }
    // Alias labels do not create independent observations of the exact same
    // physical query. Separate declarations need distinct reviewed mappings.
    const queryIdentities = configs.map(config=> {
      const {collectorId:_alias,...query} = config;
      return JSON.stringify(query);
    });
    if (new Set(queryIdentities).size !== queryIdentities.length) return [];
    return configs;
  }catch{return [];}
}
export const DIRECT_SCENARIOS=['normal-success','sequential-retry','double-click','concurrent-retries','response-loss','precommit-failure'] as const;
export type DirectScenario=typeof DIRECT_SCENARIOS[number];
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
  scenario?:DirectScenario;
  faultAdapter?:'runner-withhold-after-commit-v1'|'fixture-precommit-reject-v1';
}
export function approvedHttp(raw:string,endpointsRaw:string,correlationKey:string,operation:string):HttpReadback|undefined {
  try {
    const value=JSON.parse(raw);
    const h=value?.http;
    const fieldPath=(x:unknown):x is string=>typeof x==='string' && x.length<=256 && x.split('.').every(part=>/^[A-Za-z0-9_-]{1,64}$/.test(part)&&!['__proto__','constructor','prototype'].includes(part));
    const correlationField=fieldPath(h?.correlationField) ? h.correlationField : undefined;
    const correlationHeader=typeof h?.correlationHeader==='string' && ['idempotency-key','x-correlation-id','x-request-id'].includes(h.correlationHeader.toLowerCase()) ? h.correlationHeader.toLowerCase() : undefined;
    if(value?.version!==1 || !h || typeof h.baseUrl!=='string' || typeof h.endpoint!=='string' ||
       (h.correlationField!==undefined && correlationField===undefined) || (h.correlationHeader!==undefined && correlationHeader===undefined) || Boolean(correlationField)===Boolean(correlationHeader) || !fieldPath(h.outcomeIdField) || (h.responseCorrelationField!==undefined && !fieldPath(h.responseCorrelationField)) || !h.body || Array.isArray(h.body) || typeof h.body!=='object')return undefined;
    if (!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/?$/.test(h.baseUrl)) return undefined;
    const u=new URL(h.baseUrl);
    if(u.protocol!=='http:' || u.hostname!=='127.0.0.1' || u.pathname!=='/' || u.search || u.hash || u.username || u.password || !u.port)return undefined;
    if(!/^\/[A-Za-z0-9_/-]{1,200}$/.test(h.endpoint) || h.endpoint.startsWith('//') || h.endpoint.includes('//'))return undefined;
    const endpoints=JSON.parse(endpointsRaw);
    if(!Array.isArray(endpoints) || !endpoints.includes('POST '+h.endpoint))return undefined;
    if(h.scenario!==undefined&&!DIRECT_SCENARIOS.includes(h.scenario))return undefined;
    if(h.scenario==='response-loss'&&h.faultAdapter!=='runner-withhold-after-commit-v1')return undefined;
    if(h.scenario==='precommit-failure'&&h.faultAdapter!=='fixture-precommit-reject-v1')return undefined;
    if(h.faultAdapter!==undefined&&!['response-loss','precommit-failure'].includes(h.scenario)) return undefined;
    const bodyBytes=Buffer.byteLength(JSON.stringify(h.body));
    if(bodyBytes>16384 || !Number.isFinite(h.timeoutMs) || h.timeoutMs<100 || h.timeoutMs>10000)return undefined;
    return {kind:'http-readback-v1',baseUrl:u.origin,endpoint:h.endpoint,operation,correlationKey,...(correlationField?{correlationField}:{correlationHeader}),...(h.responseCorrelationField?{responseCorrelationField:h.responseCorrelationField}:{}),outcomeIdField:h.outcomeIdField,body:h.body,timeoutMs:h.timeoutMs,...(h.scenario?{scenario:h.scenario}:{}),...(h.faultAdapter?{faultAdapter:h.faultAdapter}:{})};
  }catch{return undefined;}
}
