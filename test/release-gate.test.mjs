import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync,execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const script=resolve('scripts/atc-release-gate.mjs'), fixture=readFileSync('examples/ci/retry-app.mjs','utf8');
test('real immutable revisions, live durable readbacks, seeded duplicate, withheld evidence and configurable gate',t=>{
  const dir=mkdtempSync(join(tmpdir(),'atc-gate-test-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const repo=join(dir,'repo');mkdirSync(repo);
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
  git('init','-q');git('config','user.email','synthetic@example.invalid');git('config','user.name','Synthetic test');
  mkdirSync(join(repo,'examples','ci'),{recursive:true});
  const target=join(repo,'examples','ci','retry-app.mjs');
  function commit(source,label){writeFileSync(target,source);git('add','.');git('commit','-qm',label);return git('rev-parse','HEAD');}
  const base=commit(fixture,'reference'),safe=commit(fixture+'\n// safe change\n','safe'),mutant=commit(fixture.replace('if (saved.changes === 1)','if (true)'),'seed duplicate');
  const go=(name,head,expected,policy='release-policy.json',extra=[])=>{
    const output=join(dir,name);
    const run=spawnSync(process.execPath,[script,'--repo',repo,'--base',base,'--head',head,'--policy','examples/ci/'+policy,'--out',output,...extra],{encoding:'utf8'});
    assert.equal(run.status,expected,run.stderr+'\n'+run.stdout);
    const read=file=>JSON.parse(readFileSync(join(output,file),'utf8'));
    const gate=read('gate-result.json'),receipt=read('receipt.json'),input=read('input.json');
    assert.equal(input.comparison.baseline.revision,base);assert.equal(input.comparison.candidate.revision,head);
    assert.equal(gate.receiptDigest,receipt.digest);assert.equal(gate.runs.length,2);
    assert.ok(gate.runs.every(r=>r.observed.firstExit===75&&r.observed.retryExit===0));
    return {gate,receipt,input,summary:readFileSync(join(output,'summary.md'),'utf8')};
  };
  const ok=go('safe',safe,0);assert.equal(ok.receipt.payload.evaluation.result.finding,'No alert');
  const bad=go('mutant',mutant,10);assert.equal(bad.receipt.payload.evaluation.result.finding,'Regression');
  assert.deepEqual(bad.input.readbacks.map(r=>r.reads.map(x=>x.count)),[[1,1],[1,2]]);
  assert.match(bad.summary,/At most one confirmation job/);
  const unknown=go('withheld',mutant,11,'release-policy.json',['--withhold-candidate']);
  assert.equal(unknown.receipt.payload.evaluation.result.finding,'Unresolved comparison');assert.equal(unknown.input.readbacks.length,1);
  const warn=go('warn',mutant,0,'release-policy-warning.json');assert.equal(warn.gate.evaluatorExit,10);assert.equal(warn.gate.gateDecision,'warn');
  const warnUnknown=go('warn-withheld',mutant,0,'release-policy-warning.json',['--withhold-candidate']);assert.equal(warnUnknown.gate.evaluatorExit,11);
  const badRef=spawnSync(process.execPath,[script,'--repo',repo,'--base','HEAD','--head',mutant,'--policy','examples/ci/release-policy.json','--out',join(dir,'bad-ref')],{encoding:'utf8'});assert.equal(badRef.status,2);
});
