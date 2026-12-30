import { test } from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {writeFrontendManifest,outputInventory,buildSourceIdentity,BUILD_FILE,verifyEntryClosure} from '../scripts/frontend-build-manifest.mjs';
test('frontend marker contains hashes of actual files; mutation and missing source stay visible',()=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-frontend-marker-'));
 try {
  writeFileSync(join(dir,'index.html'),'<html><script type="module" src="/app.js"></script></html>');
  writeFileSync(join(dir,'app.js'),'console.log(1)');
  const expected=buildSourceIdentity({VERCEL:'1',VERCEL_GIT_COMMIT_SHA:'f'.repeat(40)});
  const marker=writeFrontendManifest(dir,expected);
  assert.equal(marker.sourceRevision,'f'.repeat(40));
  assert.deepEqual(JSON.parse(readFileSync(join(dir,BUILD_FILE),'utf8')),marker);
  assert.deepEqual(outputInventory(dir),marker.files);
  writeFileSync(join(dir,'app.js'),'console.log(2)');
  assert.notDeepEqual(outputInventory(dir),marker.files);
  assert.equal(buildSourceIdentity({VERCEL:'1',VERCEL_GIT_COMMIT_SHA:'bad'}).sourceRevision,null);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('incomplete manifest cannot certify a missing module actually referenced by root HTML',()=>{
 const html='<script type="module" src="/assets/missing-entry.js"></script>';
 assert.throws(()=>verifyEntryClosure(html,{'assets/old.js':{}}),/Missing frontend entry asset/);
 assert.throws(()=>verifyEntryClosure('<script type="module" src="https://else.invalid/app.js"></script>',{'app.js':{}}),/Nonlocal/);
 assert.deepEqual(verifyEntryClosure('<script type="module" src="/app.js"></script><link rel="icon" href="/favicon.svg?v=jade">',{'app.js':{},'favicon.svg':{}}),['app.js','favicon.svg']);
});
