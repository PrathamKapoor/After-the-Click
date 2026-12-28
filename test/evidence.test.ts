import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RegistrationRun } from '../src/fixture.ts';
import { manifests, guidance } from '../src/contracts.ts';
import type { Claim } from '../src/contracts.ts';
import { evaluate } from '../src/evaluate.ts';

test('missing, stale, future and conflicting observations stay unresolved per effect', t => {
  const dir = mkdtempSync(join(tmpdir(),'click-evidence-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const build = manifests.find(m=>m.build==='C')!;
  let now = 1;
  const fixture = new RegistrationRun(dir,build,'saved','owner',()=>now++);
  fixture.submit('owner','key','payload');
  fixture.submit('owner','key','payload');
  const complete = fixture.evidence();
  const claim: Claim = { ...guidance('workshop'),id:'claim',workflow:'workshop',requiredSchedules:['saved'],confirmedAt:0,reviewer:'test' };
  const job = complete.ledgerReads.find(r=>r.effect==='job')!;
  for (const reads of [[],[{...job,observedAt:0}],[{...job,observedAt:complete.cutoff+1}],[job,{...job,count:1}]]) {
    const evidence = {...complete,ledgerReads:[...complete.ledgerReads.filter(r=>r.effect==='booking'),...reads]};
    const release = evaluate(claim, build, [evidence], 1);
    assert.equal(release.status,'Refuted');
    assert.deepEqual(release.clauses.map(c=>c.status),['Refuted','Unresolved']);
    assert.equal(release.runs[0].delivery,'Unknown');
  }
});
test('record count inconsistency leaves only affected obligation unresolved', t => {
  const dir = mkdtempSync(join(tmpdir(),'click-evidence-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const build = manifests.find(m=>m.build==='A')!;
  let now = 1;
  const fixture = new RegistrationRun(dir,build,'saved','owner',()=>now++);
  fixture.submit('owner','key','payload'); fixture.submit('owner','key','payload');
  const complete = fixture.evidence();
  const claim: Claim = { ...guidance('workshop'),id:'claim',workflow:'workshop',requiredSchedules:['saved'],confirmedAt:0,reviewer:'test' };
  const result = evaluate(claim,build,[{...complete,records:complete.records.filter(r=>r.effect!=='booking')}],1);
  assert.deepEqual(result.clauses.map(c=>c.status),['Unresolved','Supported in tested cases']);
});
