import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const fixture=readFileSync(new URL('../fixtures/external-validation/expected.json',import.meta.url));
const seal=readFileSync(new URL('../fixtures/external-validation/oracle.sha256',import.meta.url),'utf8').split(/\s+/)[0];
test('independent external case oracle remains sealed and actual SQL baselines match physical outcomes', {timeout:30000}, t=>{
  assert.equal(createHash('sha256').update(fixture).digest('hex'),seal);
  const py=spawnSync('python3',['--version'],{encoding:'utf8'});
  if(py.error){t.skip('Python 3 stdlib fixture runtime unavailable');return;}
  const run=spawnSync(process.execPath,['scripts/validate-external-baselines.mjs'],{cwd:root,encoding:'utf8',timeout:25000});
  assert.equal(run.status,0,run.stderr);
  const expected=JSON.parse(fixture), actual=JSON.parse(run.stdout).results;
  assert.equal(actual.length,8);
  for(const row of actual){
    assert.equal(row.scopedCount,expected[row.id].count,row.id+' physical SQL count');
    assert.equal(row.sqlVerdict,expected[row.id].verdict,row.id+' scope-aware SQL baseline');
  }
});
