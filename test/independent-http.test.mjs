import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {observeHttpAttempts,validateHttpObservationConfig} from '../scripts/independent-http.mjs';
const makeConfig=(baseUrl)=>({kind:'http-readback-v1',baseUrl,endpoint:'/book',correlationKey:'generated-123',operation:'booking',correlationField:'request.id',responseCorrelationField:'identity',outcomeIdField:'ticket.id',body:{request:{quantity:1}},timeoutMs:1000});
async function fixture(t,handler) {
 const seen=[];
 const server=createServer(async(req,res)=>{let text='';for await(const c of req) text+=c;seen.push({method:req.method,url:req.url,body:text});handler(req,res,seen.length,text);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>{server.closeAllConnections();server.close();});
 return {baseUrl:'http://127.0.0.1:'+server.address().port,seen};
}
test('independent HTTP observer sends exactly two identical scoped requests; retains actual different outcomes',async t=>{
 const {baseUrl,seen}=await fixture(t,(_req,res,n)=>{res.writeHead(201,{'content-type':'application/json'});res.end(JSON.stringify({identity:'generated-123',ticket:{id:'actual-'+n}}));});
 const e=await observeHttpAttempts(makeConfig(baseUrl));
 assert.deepEqual(e.attempts.map(a=>a.outcomeId),['actual-1','actual-2']);
 assert.equal(seen.length,2);assert.equal(seen[0].body,seen[1].body);assert.deepEqual(JSON.parse(seen[0].body),{request:{quantity:1,id:'generated-123'}});
 assert.ok(e.attemptsMeta.every(a=>/^[a-f0-9]{64}$/.test(a.responseDigest)));
});
test('observer fails closed on missing ID, malformed JSON, or foreign correlation',async t=>{
 for(const response of ['{}','not-json',JSON.stringify({identity:'foreign',ticket:{id:'x'}})]) {
   const {baseUrl,seen}=await fixture(t,(_req,res)=>res.end(response));
   await assert.rejects(observeHttpAttempts(makeConfig(baseUrl)));
   assert.equal(seen.length,1);
 }
});
test('observer rejects external target, URL tricks, foreign request scope, and unbounded controls',()=>{
 const c=makeConfig('http://127.0.0.1:12345');
 for(const bad of [{baseUrl:'https://example.com:443'},{baseUrl:'http://localhost:12345'},{baseUrl:'http://127.0.0.1:12345@evil.test'},{endpoint:'//evil.test/path'},{endpoint:'/../secret'},{body:{request:{id:'other'}}},{correlationField:'__proto__.bad'},{timeoutMs:90000},{body:{s:'x'.repeat(70000)}}]) assert.throws(()=>validateHttpObservationConfig({...c,...bad}));
});
test('redirect is not followed; oversized response and timeout abort cleanly',async t=>{
 const redirect=await fixture(t,(_req,res)=>{res.writeHead(302,{location:'http://example.invalid'});res.end();});
 await assert.rejects(observeHttpAttempts(makeConfig(redirect.baseUrl)));
 assert.equal(redirect.seen.length,1);
 const large=await fixture(t,(_req,res)=>res.end('x'.repeat(70000)));
 await assert.rejects(observeHttpAttempts(makeConfig(large.baseUrl)),/limit/);
 assert.equal(large.seen.length,1);
 const slow=await fixture(t,()=>{});
 await assert.rejects(observeHttpAttempts({...makeConfig(slow.baseUrl),timeoutMs:30}));
 assert.equal(slow.seen.length,1);
});
test('header-based scope is fixed to generated key and verifies equal outcomes',async t=>{
 const {baseUrl}=await fixture(t,(req,res)=>{assert.equal(req.headers['idempotency-key'],'generated-123');res.end(JSON.stringify({identity:'generated-123',ticket:{id:'same'}}));});
 const config=makeConfig(baseUrl);delete config.correlationField;config.correlationHeader='idempotency-key';
 const e=await observeHttpAttempts(config);assert.deepEqual(e.attempts.map(a=>a.outcomeId),['same','same']);
});
