import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {proposeOnboarding} from '../src/platform/onboarding-proposal.ts';
const read=(dir:string,fn:string)=>({path:fn,content:readFileSync(new URL('../fixtures/'+dir+'/'+fn,import.meta.url),'utf8')});
const docs=['package.json','server.mjs','worker.mjs'].map(f=>read('independent-async-documents',f));
const kits=['package.json','server.mjs','desk.mjs','panel.tsx'].map(f=>read('equipment-desk-55',f));
const mod=(files:typeof kits,path:string,fn:(s:string)=>string)=>files.map(f=>f.path===path?{...f,content:fn(f.content)}:f);
test('same known nine semantic fields, cited sites, no implicit authority or execution',()=>{
 const p=proposeOnboarding(docs);const exp={endpoint:'/documents/submit',table:'job_queue',promise:'Document received. Repeating the same request will not schedule another job.',idColumn:'id',correlationColumn:'request_id',databaseFile:'documents.sqlite',correlationField:'request_id',outcomeIdField:'submission_id',method:'POST'};
 for(const [k,v] of Object.entries(exp))assert.equal(p.fields[k].value,v,k);
 assert.equal(p.bindingDraft.consent,false);assert.equal(p.sourceTrace.executionAuthorized,false);assert.equal(p.sourceTrace.authority,'source-only');
 assert.ok(p.sourceTrace.links.some(l=>l.kind==='transaction'));assert.ok(p.sourceTrace.links.some(l=>l.kind==='worker'));
 for(const l of p.sourceTrace.links){const f=docs.find(f=>f.path===l.source.file)!;assert.equal(l.source.sha256,createHash('sha256').update(f.content).digest('hex'));assert.ok(l.source.line>0&&l.source.line<=f.content.split('\n').length);}
 assert.equal(p.fields.baseUrl.value,null);assert.equal(p.fields.requestBody.value,null);assert.ok(p.missingPrerequisites.some(x=>x.field==='approval'));
});
test('worker target must be actually referenced and name the same database; ambiguous effects need review',()=>{
 assert.equal(proposeOnboarding(docs.filter(f=>f.path!=='worker.mjs')).fields.table.value,null);
 assert.equal(proposeOnboarding(mod(docs,'worker.mjs',s=>s.replace('documents.sqlite','other.sqlite'))).fields.table.value,null);
 assert.equal(proposeOnboarding(mod(docs,'worker.mjs',s=>s+"\ndb.prepare('UPDATE submissions SET payload=?').run('x');")).fields.table.value,null);
 assert.equal(proposeOnboarding(mod(docs,'server.mjs',s=>s.replace("new URL('./worker.mjs',import.meta.url)","new URL(process.env.ENTRY,import.meta.url)"))).fields.table.value,null);
});
test('renamed aliased module still traces exact handler, changed source revision is a fresh unapproved draft',()=>{
 const a=proposeOnboarding(kits),changed=mod(kits,'server.mjs',s=>s.replace('./desk.mjs','./loan.mjs')).map(f=>f.path==='desk.mjs'?{...f,path:'loan.mjs'}:f),b=proposeOnboarding(changed);
 assert.notEqual(a.revisionDigest,b.revisionDigest);assert.equal(b.sourceTrace.revisionDigest,b.revisionDigest);assert.equal(b.fields.promise.provenance[0].file,'loan.mjs');assert.equal(b.fields.outcomeIdField.value,'loan_id');assert.equal(b.bindingDraft.consent,false);
 for(const kind of ['form','client','retry','handler','write','response'])assert.ok(b.sourceTrace.links.some(l=>l.kind===kind),kind);
 const broken=proposeOnboarding(kits.filter(f=>f.path!=='desk.mjs'));assert.equal(broken.fields.outcomeIdField.value,null);assert.match(broken.sourceTrace.uncertainty.join(' '),/handler/);
});
test('different method is not a linked form; computed success or failed response cannot supply identity',()=>{
 const p=proposeOnboarding(mod(mod(kits,'panel.tsx',s=>s.replace("method:'POST'","method:'GET'")),'desk.mjs',s=>s.replace('return res.status(200).json({loan_id:loan.id,correlation_id,message:',"if(!kit)return res.status(200).json({unrelated:true});return res.status(200).json({loan_id:loan.id,correlation_id,message:")));
 assert.ok(!p.sourceTrace.links.some(l=>l.kind==='client'||l.kind==='form'));assert.equal(p.fields.outcomeIdField.value,null);
});

test('same router variable in two files cannot leak an imported alias mount to the orphan',()=>{
 const p=proposeOnboarding([{path:'app.ts',content:"import {router as api} from './live'; const app=express();app.use('/v2',api);"},{path:'live.ts',content:"export const router=express.Router();router.post('/book',handler);"},{path:'other.ts',content:"export const router=express.Router();router.post('/other',h);"},{path:'client.ts',content:"axios.post('/telemetry',{});"}]);
 assert.equal(p.fields.endpoint.value,'/v2/book');assert.ok(p.interactions.some(i=>i.path==='/other'&&i.status==='INFERRED'));
 assert.ok(!p.interactions.some(i=>i.path==='/v2/other'||i.path==='/telemetry'));
});

test('a cross-module variable with no import cannot establish a mount',()=>{
 const p=proposeOnboarding([{path:'main.ts',content:"const app=express();app.use('/admin',adminRouter);"},{path:'admin.ts',content:"export const adminRouter=express.Router();adminRouter.post('/reset',h);"}]);
 assert.equal(p.fields.endpoint.value,null);assert.ok(!p.interactions.some(r=>r.path==='/admin/reset'));
});
