import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../src/server.ts';

test('unknown external revisions can be imported without granting authority', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'external04-'));
  const app = createApp(dir);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const url = await app.listen();
  const login = await fetch(url + '/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({account:'engineer'}) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const hash='a'.repeat(64);
  const text='After timeout, retry once. You will get at most one notice.';
  const phrase='at most one notice';
  const side=(revision:string,logicalRequest:string)=>({revision,sourceDigest:hash,configDigest:hash,adapter:'local-v1',
    cases:[{scenario:'saved',repetition:1,logicalRequest,cutoffNs:'200',payloadDigest:hash,attempts:2}]});
  const result = await fetch(url + '/external-comparisons', {method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({
    schemaVersion:1,project:'independent-reservation',action:'reserve',policy:'demo-1',
    claim:{schemaVersion:1,id:'guide',revision:1,text,audience:'guest',trigger:'timeout',retryCount:1,retryWindowMs:60000,boundary:'terminal',
      confirmed:true,requiredCases:[{scenario:'saved',repetition:1}],clauses:[{effect:'notice',unit:'durable records',operator:'lte',value:1,
        text:phrase,start:text.indexOf(phrase),end:text.indexOf(phrase)+phrase.length}]},
    baseline:side('release-31','request-a'),candidate:side('release-42','request-b')
  })});
  assert.equal(result.status,201);
  const body = await result.json();
  assert.equal(body.finding,'Unresolved comparison');
  assert.equal(body.authority,'Unverified import');
});
