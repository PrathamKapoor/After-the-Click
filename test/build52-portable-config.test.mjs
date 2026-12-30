import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=process.cwd(), cli=resolve(root,'scripts/atc.mjs'), policy=JSON.parse(readFileSync('examples/ci/release-policy.json'));
const go=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:30000});
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
test('portable draft, reviewed budget and policy binding, stale receipt refusal',()=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-config-')), path=join(dir,'config.json'), review=join(dir,'review.json'), out=join(dir,'output');
 try{
  assert.equal(go('init',path).status,0);
  const c=JSON.parse(readFileSync(path));const draft=JSON.parse(go('review',path).stdout);assert.equal(draft.status,'draft');assert.equal(draft.executionAuthorized,false);
  c.sourceRevision='a'.repeat(40);c.candidateRevision='b'.repeat(40);c.trustedPolicyRoot=root;c.policy='examples/ci/release-policy.json';c.output=out;
  c.reviewed.failureBudget={maxCases:0,maxRuns:0};writeFileSync(path,JSON.stringify(c));
  assert.equal(go('review',path,'--approve-digest',sha(path),'--out',review).status,2);assert.equal(existsSync(review),false);
  c.reviewed.failureBudget={maxCases:1,maxRuns:2};c.reviewed.obligations=policy.reviewed.obligations;c.reviewed.interactions=[policy.action];c.reviewed.collectorMappings=[{collectorPath:policy.collectorPath}];c.reviewed.experimentCapabilities=['retry'];writeFileSync(path,JSON.stringify(c));
  assert.equal(go('review',path).status,0);
  assert.equal(go('review',path,'--approve-digest',sha(path),'--out',review).status,0);
  c.reviewed.failureBudget.maxRuns=1;writeFileSync(path,JSON.stringify(c));assert.equal(go('investigate',path,review,'--trusted-local').status,2);assert.equal(existsSync(out),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
