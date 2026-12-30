import {test} from 'node:test';
import assert from 'node:assert/strict';
import {originMatchesHost,readJsonBody} from '../src/platform/workspace-http.ts';
test('workspace origin includes the scheme and rejects a cross-site fetch indicator',()=>{
 const url='https://example.invalid/api/workspace/projects';
 for(const origin of ['http://example.invalid','https://example.invalid/path','https://else.invalid','null'])
   assert.equal(originMatchesHost(new Request(url,{headers:{origin}})),false);
 assert.equal(originMatchesHost(new Request(url,{headers:{origin:'https://example.invalid'}})),true);
 assert.equal(originMatchesHost(new Request(url,{headers:{'sec-fetch-site':'cross-site'}})),false);
});
test('workspace JSON enforces actual UTF8 bytes, cancellation and malformed payloads',async()=>{
 const url='https://example.invalid/api/workspace/projects';
 const req=(body:BodyInit,extra={})=>new Request(url,{method:'POST',body,...extra});
 assert.deepEqual(await readJsonBody(req('{"k":"✓"}'),12),{k:'✓'});
 await assert.rejects(readJsonBody(req('{"k":"✓"}'),10),{status:413});
 await assert.rejects(readJsonBody(req(new Uint8Array([0xff])),20),{status:400});
 await assert.rejects(readJsonBody(req('[]'),20),{status:400});
 let cancelled=false; const controller=new AbortController();
 const stream=new ReadableStream({cancel(){cancelled=true;}});
 const pending=readJsonBody(new Request(url,{method:'POST',body:stream,signal:controller.signal,duplex:'half'} as RequestInit));
 controller.abort();
 await assert.rejects(pending,{status:408});
 assert.equal(cancelled,true);
});
