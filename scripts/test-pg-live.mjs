#!/usr/bin/env node
// Actual disposable PostgreSQL acceptance. Never reads DATABASE_URL/POSTGRES_URL
// from the environment and never connects to a pre-existing server.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,existsSync,realpathSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {Client} from 'pg';
import {betterAuth} from 'better-auth';
import {getMigrations} from 'better-auth/db/migration';
import {sql} from 'kysely';
import {createWorkspaceDb,migrateWorkspaceDb,postgresTransport} from '../src/platform/db.ts';
import {resolveDatabaseUrl} from '../src/platform/server-env.ts';
import {buildAuthOptions,createAuthSetup} from '../src/platform/auth.ts';
import {handleWorkspaceRequest,handleRunnerRequest} from '../src/platform/workspace-http.ts';
import {scopedPostgresRead} from './independent-postgres.mjs';

const argv=process.argv.slice(2);
const binaryDir=argv.length===2&&argv[0]==='--pg-bin'&&isAbsolute(argv[1])?argv[1]:null;
const exe=name=>join(binaryDir??'',name+(process.platform==='win32'?'.exe':''));
if(!binaryDir||!['initdb','postgres','pg_ctl'].every(x=>existsSync(exe(x)))||process.getuid?.()===0){
 console.log(JSON.stringify({status:'BLOCKED_RUNTIME',reason:'Supply --pg-bin ABSOLUTE directory with initdb, postgres and pg_ctl as an ordinary non-root operator. No ambient DATABASE_URL is used.'}));process.exit(2);
}
const started=Date.now(),results=[];
const ok=(name,detail)=>{results.push({name,status:'PASS',detail});console.log('PASS '+name+' — '+detail);};
const root=mkdtempSync(join(tmpdir(),'atc-pg-live-')),data=join(root,'data'),socket=join(root,'socket');mkdirSync(socket);
const env={PATH:process.platform==='win32'?[binaryDir,process.env.SystemRoot&&join(process.env.SystemRoot,'System32')].filter(Boolean).join(';'): '/usr/local/bin:/usr/bin:/bin',LANG:'C',LC_ALL:'C'};
if(process.platform==='win32'){
 for(const name of ['SystemRoot','SystemDrive','ComSpec','TEMP','TMP','USERNAME','USERPROFILE']){
  if(process.env[name])env[name]=process.env[name];
 }
}
const run=(program,args)=>spawnSync(exe(program),args,{env,encoding:'utf8',timeout:60000,maxBuffer:1024*1024});
let server,db,setup,otherDb,admin;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let failure=false;
try{
 const version=run('postgres',['--version']);assert.equal(version.status,0);ok('actual server binary',version.stdout.trim());
 const init=run('initdb',['-D',data,'-U','atc_owner','-A','trust','--no-locale','--encoding=UTF8']);if(init.status!==0)throw new Error('Disposable initdb failed: '+String(init.error?.message??init.stderr??'').slice(0,240));
 const pick=createServer();await new Promise(r=>pick.listen(0,'127.0.0.1',r));const port=pick.address().port;await new Promise(r=>pick.close(r));
 // Only loopback, a fresh cluster, synthetic data, explicit high port and no
 // external credentials. Unix domain socket is under the disposable root.
 server=spawn(exe('postgres'),['-D',data,'-h','127.0.0.1','-p',String(port),...(process.platform==='win32'?[]:['-c','unix_socket_directories=']),'-c','max_connections=20'],{env,stdio:['ignore','ignore','pipe'],windowsHide:true});
 let serverError='';server.stderr.on('data',c=>{if(serverError.length<4000)serverError+=c;});
 const config={host:'127.0.0.1',port,user:'atc_owner',database:'postgres',ssl:false,connectionTimeoutMillis:500};
 for(let i=0;i<100;i++){
   const c=new Client(config);try{await c.connect();admin=c;break;}catch{await c.end().catch(()=>{});if(server.exitCode!==null)break;await sleep(100);}
 }
 if(!admin)throw new Error('Disposable local server failed to become ready: '+serverError.replaceAll(root,'[scratch]').slice(-500));
 const info=await admin.query('select version() as version');ok('real PostgreSQL initialized',info.rows[0].version.split(' on ')[0]);
 await admin.query('create database atc54qa');
 const databaseUrl='postgres://atc_owner@127.0.0.1:'+port+'/atc54qa';
 assert.equal(postgresTransport(databaseUrl),'tcp-loopback');
 assert.equal(resolveDatabaseUrl({DATABASE_URL:databaseUrl,POSTGRES_URL:'not-used'}).source,'DATABASE_URL');assert.equal(resolveDatabaseUrl({POSTGRES_URL:databaseUrl}).source,'POSTGRES_URL');ok('configuration precedence','DATABASE_URL explicit; POSTGRES_URL fallback; values never logged');
 ({db}=createWorkspaceDb({databaseUrl}));
 const auth=betterAuth(buildAuthOptions({db,engine:'postgres',googleClientId:'qa-local-id',googleClientSecret:'qa-local-only',publicOrigin:'http://localhost:4174',allowTestPasswordAuth:true,rateLimitEnabled:false}));
 const plan=await getMigrations(auth.options);if(plan.unsafeChanges?.length)throw Error('Unsafe schema migration');
 await plan.runMigrations();
 const first=await migrateWorkspaceDb(db,'postgres');assert.ok(first.applied.length>=9);ok('schema and migrations',first.applied.length+' workspace migrations');
 assert.equal((await migrateWorkspaceDb(db,'postgres')).applied.length,0);ok('migration idempotence','second run applied zero');
 // Two independent pools compete on an explicitly reconstructed preceding
 // migration boundary. This fixture is not a historical package replay.
 await sql.raw('alter table source_snapshots drop column proposal_json').execute(db);
 await db.deleteFrom('atc_migrations').where('id','=','009-onboarding-proposal').execute();
 ({db:otherDb}=createWorkspaceDb({databaseUrl}));
 const upgraded=await Promise.all([migrateWorkspaceDb(db,'postgres'),migrateWorkspaceDb(otherDb,'postgres')]);
 assert.equal(upgraded.flatMap(x=>x.applied).filter(x=>x==='009-onboarding-proposal').length,1);ok('concurrent upgrade','one migration across two independent pools, other idempotent');
 const ORIGIN='http://localhost:4174';
 setup=createAuthSetup({environment:{databaseUrl,googleClientId:'qa-local-id',googleClientSecret:'qa-local-only',authSecret:'qa-synthetic-long-secret',allowTestPasswordAuth:true,rateLimitEnabled:false,publicOrigin:ORIGIN},databaseConfig:{databaseUrl}});
 assert.equal(setup.available,true);
 async function sign(tag){const r=await setup.auth.handler(new Request(ORIGIN+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email:tag+'@local.qa',password:'Str0ngPass!x',name:'Synthetic '+tag})}));assert.equal(r.status,200);return r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');}
 const owner=await sign('owner'),outsider=await sign('outsider');
 async function request(path,method='GET',body,cookie=owner,token){const r=await (token?handleRunnerRequest:handleWorkspaceRequest)(setup,new Request(ORIGIN+path,{method,headers:{'content-type':'application/json',cookie,...(token?{authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)}));return {status:r.status,data:await r.json()};}
 async function api(path,method='GET',body,cookie=owner,token){const r=await request(path,method,body,cookie,token);assert.ok(r.status<400,path+' returned '+r.status);return r.data;}
 const overview=await api('/api/workspace/overview'),ws=overview.workspaces[0].id;
 const project=await api('/api/workspace/workspaces/'+ws+'/projects','POST',{name:'PG fixture'}),p='/api/workspace/projects/'+project.id;
 assert.ok((await request(p+'/source','GET',undefined,outsider)).status>=400);ok('account/project scope','foreign account blocked');
 const now=new Date().toISOString(),ownerId=overview.user.id;
 // Real rollback and unique/FK failures; no catch-as-success concurrent writes.
 await assert.rejects(db.transaction().execute(async trx=>{await trx.insertInto('projects').values({id:'rollback-probe',workspace_id:ws,name:'Probe',created_at:now}).execute();throw Error('rollback');}),/rollback/);
 assert.equal(await otherDb.selectFrom('projects').where('id','=','rollback-probe').select('id').executeTakeFirst(),undefined);
 await assert.rejects(db.insertInto('projects').values({id:'bad-fk',workspace_id:'missing',name:'bad',created_at:now}).execute());
 await assert.rejects(db.insertInto('workspace_members').values({workspace_id:ws,user_id:ownerId,role:'owner',created_at:now}).execute());
 await Promise.all(Array.from({length:12},(_,i)=>(i%2?db:otherDb).insertInto('audit_events').values({id:'concurrent-'+i,workspace_id:ws,actor_user_id:ownerId,action:'qa.concurrent',target:'fixture',created_at:now}).execute()));
 assert.equal((await db.selectFrom('audit_events').where('action','=','qa.concurrent').select('id').execute()).length,12);ok('transactions pooling and constraints','rollback invisible to second pool; foreign key/unique rejected; 12 writes persisted');
 const snapshot=await api(p+'/source','POST',{files:[{path:'server.js',content:"app.post('/holds', h);\ndb.prepare('INSERT INTO holds (id) VALUES (?)').run('1');\n"}]});
 await api(p+'/obligations','POST',{snapshotId:snapshot.snapshotId});
 const obligation=(await api(p+'/obligations')).obligations.find(x=>x.kind==='at_most_once');assert.ok(obligation);
 await api(p+'/obligations/'+obligation.id,'POST',{decision:'approved'});
 await api(p+'/bindings','POST',{revisionDigest:snapshot.digest,startupManifest:JSON.stringify(['node','fixture.js']),readinessCheck:'local synthetic',authorizedEndpoints:'[]',collectorConfig:'{}',consent:true});
 const inv=await api(p+'/investigation-runs','POST',{obligationId:obligation.id,budgetCents:200});
 await Promise.all(Array.from({length:6},()=>api(p+'/investigation-runs/'+inv.id+'/advance','POST')));
 const jobs=await db.selectFrom('execution_jobs').where('project_id','=',project.id).selectAll().execute();assert.equal(jobs.length,1);ok('concurrent advancement','six calls produced one job');
 const reg=await api(p+'/runners','POST',{});
 const polled=await api('/api/runner/poll','POST',{},owner,reg.token),lease=polled.lease;assert.equal(lease.id,jobs[0].id);
 const heartbeat=await api('/api/runner/poll','POST',{progress:{jobId:lease.id,leaseId:lease.leaseId}},owner,reg.token);assert.equal(heartbeat.status,'running');
 const wrong=await request('/api/runner/jobs/'+lease.id+'/complete','POST',{leaseId:'wrong-attempt',ok:true},owner,reg.token);assert.ok(wrong.status>=400);
 await api(p+'/investigation-runs/'+inv.id,'DELETE');
 const completion=await api('/api/runner/jobs/'+lease.id+'/complete','POST',{leaseId:lease.leaseId,ok:true},owner,reg.token);assert.equal(completion.accepted,false);
 const state=await api(p+'/investigation-runs/'+inv.id);assert.equal(state.status,'cancelled');ok('lease renewal, cancellation and completion fencing','wrong attempt denied; late completion refused; cancelled state immutable');
 // Independent target collector uses a physically read-only role and ordinary
 // tables; an invented view and an overprivileged role are rejected.
 await sql.raw("create table qa_target(id text primary key, request_id text not null, status text not null)").execute(db);
 await sql.raw("insert into qa_target values ('one','key-1','reserved'),('foreign','other','reserved')").execute(db);
 await sql.raw("create role atc_readonly login").execute(db);
 await sql.raw("grant connect on database atc54qa to atc_readonly").execute(db);
 await sql.raw("grant usage on schema public to atc_readonly").execute(db);
 await sql.raw("grant select on qa_target to atc_readonly").execute(db);
 await sql.raw("create view fabricated as select 'invented'::text as id,'key-1'::text as request_id,'reserved'::text as status").execute(db);
 await sql.raw("grant select on fabricated to atc_readonly").execute(db);
 const collector={kind:'postgres-readback-v1',host:'127.0.0.1',port,database:'atc54qa',user:'atc_readonly',schema:'public',table:'qa_target',idColumn:'id',correlationColumn:'request_id',correlationKey:'key-1',stateColumn:'status'};
 const options={env:{ATC_ALLOWED_POSTGRES_TARGETS:JSON.stringify([{port,database:'atc54qa',user:'atc_readonly'},{port,database:'atc54qa',user:'atc_owner'}])}};
 assert.deepEqual(scopedPostgresRead(collector,options),[{id:'one',state:'reserved'}]);assert.throws(()=>scopedPostgresRead({...collector,table:'fabricated'},options));assert.throws(()=>scopedPostgresRead({...collector,user:'atc_owner'},options));
 const readOnly=new Client({...config,database:'atc54qa',user:'atc_readonly'});await readOnly.connect();try{await assert.rejects(readOnly.query("insert into qa_target values ('bad','key-1','reserved')"));}finally{await readOnly.end();}
 ok('independent PostgreSQL readback','exact scoped physical row; foreign excluded; view and overprivileged role rejected; role cannot insert');
 // Exercise actual PG readback through a planned manifest and the normal
 // runner evidence publication path. The fixture explicitly seeds the target
 // write (no external application call), then a read-only worker verifies it.
 const {kind,correlationKey:unusedKey,...readbackFields}=collector;
 await api(p+'/bindings','POST',{revisionDigest:snapshot.digest,startupManifest:JSON.stringify(['node','fixture.js']),readinessCheck:'local synthetic',authorizedEndpoints:'[]',collectorConfig:JSON.stringify({version:1,scriptSha256:'a'.repeat(64),readbacks:[{...readbackFields,kind:'postgres',id:'pg_reader'}]}),consent:true});
 const nextInv=await api(p+'/investigation-runs','POST',{obligationId:obligation.id,budgetCents:200});await api(p+'/investigation-runs/'+nextInv.id+'/advance','POST');
 const nextLease=(await api('/api/runner/poll','POST',{},owner,reg.token)).lease;
 const declaration=nextLease.manifest.steps.flatMap(step=>step.producesEvidence??[]).find(d=>d.collector==='postgres');assert.ok(declaration);
 const bound=JSON.parse(declaration.uri),observedAtBefore=new Date().toISOString();assert.equal(scopedPostgresRead(bound,options).length,0);
 await sql`insert into qa_target values ('published',${bound.correlationKey},'reserved')`.execute(db);
 const afterRows=scopedPostgresRead(bound,options),observedAtAfter=new Date().toISOString();assert.equal(afterRows.length,1);
 const publication=await api('/api/runner/jobs/'+nextLease.id+'/complete','POST',{leaseId:nextLease.leaseId,ok:true,evidence:[{collector:'postgres',scope:declaration.scope,completeness:'full',sourceIdentity:nextLease.manifest.revisionDigest,runId:nextLease.id,effectId:declaration.effectId,payload:{table:bound.table,rows:afterRows,correlationKey:bound.correlationKey,operation:bound.operation,collectorProtocol:bound.kind,scriptSha256:bound.scriptSha256,beforeCount:0,afterCount:afterRows.length,collectorId:bound.collectorId,observedAtBefore,observedAtAfter}}]},owner,reg.token);
 assert.equal(publication.evidenceStored,1);
 const published=(await api(p+'/jobs/'+nextLease.id+'/evidence')).evidence;assert.equal(published.length,1);
 await api(p+'/jobs/'+nextLease.id+'/evidence','POST',{evidenceId:published[0].id,reason:'Explicit synthetic withdrawal'});
 const persisted=await otherDb.selectFrom('evidence_records').where('id','=',published[0].id).select(['withdrawn_at','payload']).executeTakeFirst();assert.ok(persisted.withdrawn_at);assert.equal(JSON.parse(persisted.payload).rows[0].id,'published');
 ok('evidence persistence and withdrawal','independent PG row published through fenced completion; withdrawal preserves record on second pool');

 // Pool restart and preserved persisted state.
 await db.destroy();db=undefined;await otherDb.destroy();otherDb=undefined;({db}=createWorkspaceDb({databaseUrl}));
 assert.equal((await db.selectFrom('investigations_ext').where('id','=',inv.id).select('status').executeTakeFirst()).status,'cancelled');
 assert.equal((await db.selectFrom('execution_jobs').where('id','=',lease.id).select('status').executeTakeFirst()).status,'cancelled');ok('pool restart recovery','cancelled job and investigation persisted');

 // Actual postmaster restart, not a connection-pool restart. All data is in the
 // fresh synthetic cluster created above. Exercise WAL recovery of committed
 // evidence and rollback of a write left open when the server is stopped.
 await db.destroy();db=undefined;await setup.db.destroy();setup=undefined;
 const oldStart=(await admin.query('SELECT pg_postmaster_start_time()::text AS t')).rows[0].t;
 const uncommitted=new Client({...config,database:'atc54qa'});uncommitted.on('error',()=>{});
 await uncommitted.connect();await uncommitted.query('BEGIN');await uncommitted.query("INSERT INTO qa_target VALUES ('unfinished','interrupted','uncommitted')");
 await admin.end();admin=undefined;
 const oldPid=server.pid,stopped=new Promise(r=>server.once('exit',r));
 const halt=run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);assert.equal(halt.status,0);
 await stopped;await uncommitted.end().catch(()=>{});
 server=spawn(exe('postgres'),['-D',data,'-h','127.0.0.1','-p',String(port),...(process.platform==='win32'?[]:['-c','unix_socket_directories=']),'-c','max_connections=20'],{env,stdio:['ignore','ignore','pipe'],windowsHide:true});server.stderr.resume();
 assert.notEqual(server.pid,oldPid);
 for(let i=0;i<100;i++){const c=new Client({...config,database:'atc54qa'});try{await c.connect();admin=c;break;}catch{await c.end().catch(()=>{});if(server.exitCode!==null)break;await sleep(100);}}
 assert.ok(admin,'Restarted postmaster must accept fresh TCP sessions');
 const nextStart=(await admin.query('SELECT pg_postmaster_start_time()::text AS t')).rows[0].t;
 assert.notEqual(nextStart,oldStart);
 assert.equal((await admin.query("SELECT id FROM qa_target WHERE id='unfinished'")).rowCount,0);
 assert.equal((await admin.query("SELECT id FROM qa_target WHERE id='published'")).rowCount,1);
 ({db}=createWorkspaceDb({databaseUrl}));
 const reopened=await db.selectFrom('evidence_records').where('id','=',published[0].id).select(['withdrawn_at','payload']).executeTakeFirstOrThrow();
 assert.ok(reopened.withdrawn_at);assert.deepEqual(JSON.parse(reopened.payload),JSON.parse(persisted.payload));
 assert.equal((await db.selectFrom('execution_jobs').where('id','=',lease.id).select('status').executeTakeFirst()).status,'cancelled');
 assert.deepEqual(scopedPostgresRead(collector,options),[{id:'one',state:'reserved'}]);
 ok('postmaster crash recovery','fresh process and TCP connections; committed row, withdrawn receipt and cancelled job persisted; interrupted transaction absent; read-only observer reconnected');
}catch(error){failure=true;console.error('FAIL '+String(error?.message??error).replace(/postgres(?:ql)?:\/\/[^\s]+/gi,'[database URL redacted]').slice(0,500));}
finally{
 await setup?.db?.destroy().catch(()=>{});await db?.destroy().catch(()=>{});await otherDb?.destroy().catch(()=>{});await admin?.end().catch(()=>{});
 const alive=()=>server&&server.exitCode===null&&server.signalCode===null;
 const waitExit=async ms=>{if(!alive())return;await Promise.race([new Promise(r=>server.once('exit',r)),sleep(ms)]);};
 if(alive()){const stop=run('pg_ctl',['-D',data,'-m','fast','-w','stop']);if(stop.status!==0){failure=true;server.kill('SIGTERM');}await waitExit(5000);if(alive()){failure=true;server.kill('SIGKILL');await waitExit(2000);}}
 if(alive()){failure=true;console.error('FAIL server cleanup uncertain');}
 else{rmSync(root,{recursive:true,force:true});ok('connection and disposable cleanup','server stopped; private cluster removed');}
 console.log(JSON.stringify({status:failure?'FAIL':'PASS',runtime:'actual disposable PostgreSQL',results,elapsedMs:Date.now()-started}));
}
process.exitCode=failure?1:0;
