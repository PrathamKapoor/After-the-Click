// Portable PostgreSQL readback via local psql (no package or hosted account).
// Only explicit disposable loopback targets are supported. This module never
// creates roles/databases, and never imports application-declared rows.
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
const PSQL=['/usr/bin/psql','/usr/local/bin/psql'].find(existsSync);
const require=createRequire(import.meta.url);
const PG_TCP=(()=>{try{return !!require.resolve('pg')}catch{return false}})();
const identifier = (name) => {
  if(typeof name!=='string'||! /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name))throw new Error('Invalid PostgreSQL identifier');
  return '"'+name+'"';
};
export function postgresCapability() {
  return {available:PG_TCP,reason:PG_TCP?'Pinned TCP driver available; approved disposable local database still required':'TCP driver unavailable',kind:'postgres-readback-v1',psqlAvailable:!!PSQL};
}
export function postgresReadPlan(config,{env=process.env}={}) {
  if(!config||config.kind!=='postgres-readback-v1'||config.host!=='127.0.0.1')throw new Error('Only explicitly approved local PostgreSQL readback is supported');
  if(!Number.isInteger(config.port)||config.port<1024||config.port>65535)throw new Error('Explicit disposable PostgreSQL port required');
  identifier(config.database);identifier(config.user);
  const approved=JSON.parse(env.ATC_ALLOWED_POSTGRES_TARGETS??'[]');
  if(!Array.isArray(approved)||!approved.some(a=>a?.port===config.port&&a?.database===config.database&&a?.user===config.user))throw new Error('PostgreSQL target not operator-approved');
  const table=identifier(config.schema??'public')+'.'+identifier(config.table);
  const id=identifier(config.idColumn),correlation=identifier(config.correlationColumn);
  if(typeof config.correlationKey!=='string'||! /^[A-Za-z0-9_:.\-]{1,128}$/.test(config.correlationKey))throw new Error('Invalid PostgreSQL correlation identity');
  const state=config.stateColumn?", 'state', "+identifier(config.stateColumn):'';
  // Correlation is restricted to literal-safe characters above. Every identifier
  // is validated and quoted. Enforce a read-only transaction and finite result.
  const query="BEGIN READ ONLY; SELECT COALESCE(json_agg(record),'[]'::json)::text FROM (SELECT json_build_object('id',"+id+"::text"+state+") AS record FROM "+table+" WHERE "+correlation+"::text = '"+config.correlationKey+"' ORDER BY "+id+" LIMIT 10001) AS observed; COMMIT;";
  return {args:['--no-psqlrc','--no-password','--host=127.0.0.1','--port='+config.port,'--username='+config.user,'--dbname='+config.database,'--tuples-only','--no-align','--quiet','--set=ON_ERROR_STOP=1','--command='+query],query};
}
export function scopedPostgresRead(config,options) {
  postgresReadPlan(config,options);
  if(!PG_TCP)throw new Error('PostgreSQL collector unavailable: TCP driver missing');
  // Isolate connection ownership from the runner. No ambient database URLs or
  // libpq settings are inherited and the worker never logs raw driver errors.
  const allowed=options?.env??process.env;
  const worker=fileURLToPath(new URL('./postgres-read-worker.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[worker],{input:JSON.stringify(config),
    env:{PATH:process.platform==='win32'?'': '/usr/local/bin:/usr/bin:/bin',
      ...(process.platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{}),
      ATC_ALLOWED_POSTGRES_TARGETS:allowed.ATC_ALLOWED_POSTGRES_TARGETS??'[]'},
    encoding:'utf8',timeout:8000,maxBuffer:2*1024*1024});
  if(result.status!==0||result.error) {const stage=/collector-stage:(validate|connect|transaction|relation|attributes|records)(?::[A-Z0-9]{5})?/.exec(result.stderr??'');throw new Error('PostgreSQL local readback failed; no authoritative evidence collected'+(stage?' ('+stage[0]+')':''));}
  const rows=JSON.parse(result.stdout.trim());
  if(!Array.isArray(rows)||rows.length>10000||rows.some(row=>!row||typeof row.id!=='string'||!row.id.trim()))throw new Error('Invalid or incomplete PostgreSQL readback');
  const ids=new Set(rows.map(row=>row.id));
  if(ids.size!==rows.length)throw new Error('Non-unique PostgreSQL durable record identity');
  return rows;
}
