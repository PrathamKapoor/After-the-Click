import { test } from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {writeFrontendManifest,outputInventory,buildSourceIdentity,BUILD_FILE} from '../scripts/frontend-build-manifest.mjs';
test('frontend marker contains hashes of actual files; mutation and missing source stay visible',()=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-frontend-marker-'));
 try {
  writeFileSync(join(dir,'index.html'),'<html></html>');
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
