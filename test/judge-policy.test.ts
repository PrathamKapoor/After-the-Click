import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const demoDirectory = resolve(tmpdir(),'atc-judge-policy-test');
import { judgeConfiguration, judgeAccount, permitsJudgeRoute } from '../src/judge-policy.ts';

test('judge configuration requires an explicit absolute data path and bounded port', () => {
  assert.throws(()=>judgeConfiguration({JUDGE_MODE:'1',PORT:'8080'}),/DEMO_DIR/);
  assert.throws(()=>judgeConfiguration({JUDGE_MODE:'1',PORT:'0',DEMO_DIR:'./relative'}),/DEMO_DIR|PORT/);
  assert.throws(()=>judgeConfiguration({JUDGE_MODE:'1',PORT:'123456',DEMO_DIR:demoDirectory}),/PORT/);
  const settings=judgeConfiguration({JUDGE_MODE:'1',PORT:'8080',DEMO_DIR:demoDirectory});
  assert.equal(settings.mode,'judge');
  assert.equal(settings.port,8080);
  assert.equal(settings.dataDir,demoDirectory);
  assert.throws(()=>judgeConfiguration({JUDGE_MODE:'1',PORT:'8080',DEMO_DIR:demoDirectory,PUBLIC_ORIGIN:'https://proxy.example/path'}),/PUBLIC_ORIGIN/);
  assert.equal(judgeConfiguration({JUDGE_MODE:'1',PORT:'8080',DEMO_DIR:demoDirectory,PUBLIC_ORIGIN:'https://proxy.example'}).publicOrigin,'https://proxy.example');
});
test('judge identities are isolated and privileged routes are denied',()=>{
  const a=judgeAccount('engineer');
  const b=judgeAccount('engineer');
  assert.notEqual(a.account,b.account);
  assert.equal(a.role,'engineer');
  assert.equal(permitsJudgeRoute('POST','/sessions'),true);
  assert.equal(permitsJudgeRoute('GET','/workspace'),true);
  assert.equal(permitsJudgeRoute('POST','/source-analysis'),false);
  assert.equal(permitsJudgeRoute('POST','/trace-import'),false);
  assert.equal(permitsJudgeRoute('POST','/comparisons/11111111-1111-1111-1111-111111111111/reviews'),false);
  assert.equal(permitsJudgeRoute('GET','/comparisons/11111111-1111-1111-1111-111111111111/source'),false);
  assert.equal(permitsJudgeRoute('POST','/unlisted-operation'),false);
});
