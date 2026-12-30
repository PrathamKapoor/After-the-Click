// Internal read-only collector worker. The caller supplies only reviewed
// synthetic loopback scope; independently revalidate before connecting.
import {Client} from 'pg';
import {postgresReadPlan} from './independent-postgres.mjs';
const chunks=[];let total=0;
for await(const chunk of process.stdin){total+=chunk.length;if(total>32768)process.exit(1);chunks.push(chunk);}
let client,stage="validate";
try{
  const config=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  postgresReadPlan(config); // local operator allowlist and identifiers
  const id=x=>'"'+x+'"'; // all identifiers validated above
  stage="connect";
  client=new Client({host:'127.0.0.1',port:config.port,database:config.database,user:config.user,ssl:false,connectionTimeoutMillis:3000,statement_timeout:3000,lock_timeout:1000,query_timeout:4500});
  await client.connect();
  stage='transaction';
  await client.query('BEGIN READ ONLY');
  stage='relation';
  const relation=await client.query(`SELECT c.oid, c.relkind, r.rolsuper, r.rolcreaterole, r.rolcreatedb,
    has_table_privilege(current_user,c.oid,'INSERT') as ins,has_table_privilege(current_user,c.oid,'UPDATE') as upd,
    has_table_privilege(current_user,c.oid,'DELETE') as del,has_table_privilege(current_user,c.oid,'TRUNCATE') as trunc
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON c.relnamespace=n.oid
    JOIN pg_catalog.pg_roles r ON r.rolname=current_user WHERE n.nspname=$1 AND c.relname=$2`,[config.schema??'public',config.table]);
  const rel=relation.rows[0];
  if(relation.rows.length!==1||rel.relkind!=='r'||rel.rolsuper||rel.rolcreaterole||rel.rolcreatedb||rel.ins||rel.upd||rel.del||rel.trunc)throw new Error('Unreviewed relation or overprivileged collector');
  stage='attributes';
  const columns=[config.idColumn,config.correlationColumn,...(config.stateColumn?[config.stateColumn]:[])];
  const attrs=await client.query(`SELECT a.attname,t.typname,n.nspname, a.attgenerated
    FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON a.atttypid=t.oid
    JOIN pg_catalog.pg_namespace n ON t.typnamespace=n.oid WHERE a.attrelid=$1 AND a.attnum>0 AND NOT a.attisdropped`,[rel.oid]);
  const types=new Set(['text','varchar','bpchar','uuid','int2','int4','int8','bool','numeric','float4','float8']);
  if(columns.some(c=>!attrs.rows.some(a=>a.attname===c&&a.nspname==='pg_catalog'&&types.has(a.typname)&&!a.attgenerated)))throw new Error('Unsupported record column type or generated column');
  const table=id(config.schema??'public')+'.'+id(config.table),state=config.stateColumn?', '+id(config.stateColumn)+' AS state':'';
  stage='records';
  const records=await client.query('SELECT '+id(config.idColumn)+'::text AS id'+state+' FROM '+table+' WHERE '+id(config.correlationColumn)+'::text=$1 ORDER BY '+id(config.idColumn)+' LIMIT 10001',[config.correlationKey]);
  if(records.rows.length>10000)throw new Error('Collector result cap exceeded');
  await client.query('COMMIT');
  process.stdout.write(JSON.stringify(records.rows));
}catch(error){console.error('collector-stage:'+stage+(typeof error?.code==='string'&&/^[A-Z0-9]{5}$/.test(error.code)?':'+error.code:''));process.exitCode=1;}finally{if(client)await client.end().catch(()=>{});}
