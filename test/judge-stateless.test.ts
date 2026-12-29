import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { compareJudge, judgeMetadata, judgeProvenance, validateJudgeParameters } from '../src/judge-stateless.ts';
import { compareHandler, versionHandler } from '../src/judge-http.ts';
import compare from '../api/compare.ts';
import version from '../api/version.ts';
import { digest } from '../src/contracts.ts';
import { createJudgeRequest, judgeDefaults } from '../src/judge-contract.ts';

const request = (value:unknown,headers:Record<string,string>={}) => new Request('https://judge.example/api/compare',{
  method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(value)
});

test('actual public stateless judge executes SQLite records for all release pairings/schedules', () => {
  const sandbox=mkdtempSync(join(tmpdir(),'atc-judge-test-'));
  try {
    const builds=['A','B','C'] as const;
    const schedules=['saved','closed','late_save','late_stop'] as const;
    const counts=[{booking:1,job:1},{booking:1,job:2},{booking:2,job:2}];
    for (const schedule of schedules) for (const baseline of builds) for (const candidate of builds) {
      const expected=(build:typeof builds[number]) => schedule==='closed'||schedule==='late_stop'
        ? counts[0] : counts[builds.indexOf(build)];
      const response=compareJudge({baseline,candidate,schedule,repeats:3},{temporaryRoot:sandbox});
      assert.deepEqual(response.executed,{baseline,candidate,schedule,withhold:false,effects:['booking','job'],repeats:3,workflow:'workshop'});
      assert.equal(response.delivery,'Unknown');
      assert.equal(response.evidence.retained,false);
      for (const [index,build] of [baseline,candidate].entries()) {
        const release=response.releases[index];
        assert.equal(release.first.status,504);
        assert.equal(release.retry.status,200);
        assert.equal(release.retry.screen,'Request processed');
        assert.deepEqual(release.counts,expected(build));
        assert.equal(release.result.runs.length,3);
        assert.deepEqual(release.result.runs.map(run=>run.repetition),[1,2,3]);
        assert.equal(new Set(release.result.runs.map(run=>run.id)).size,3);
        for (const run of release.result.runs) {
          assert.equal(run.records.length,expected(build).booking+expected(build).job);
          assert.equal(run.ledgerReads.length,2);
          assert.ok(run.ledgerReads.every(read=>read.complete));
          assert.ok(run.terminal);
        }
      }
      const left=builds.indexOf(baseline),right=builds.indexOf(candidate);
      const expectedFinding=schedule==='closed'||schedule==='late_stop'||left===0&&right===0
        ? 'No alert' : left<right ? 'Regression' :
          left===right ? 'Existing defect' : right===0?'Possible fix in tested cases':'Existing defect';
      assert.equal(response.comparison.finding,expectedFinding,`${baseline}→${candidate} ${schedule}`);
      const {receiptDigest,receiptDigestAlgorithm,...base}=response.evidence;
      assert.equal(receiptDigest,digest({...response,evidence:base}));
      assert.match(receiptDigestAlgorithm,/SHA-256/);
      assert.deepEqual(readdirSync(sandbox),[],'all isolated ledgers must be removed');
    }
  } finally {rmSync(sandbox,{recursive:true,force:true});}
});

test('withholding removes authoritative counts, records, and durable witness events, not only headline labels', () => {
  const response=compareJudge({baseline:'A',candidate:'B',schedule:'saved',withhold:true});
  assert.equal(response.comparison.finding,'Unresolved comparison');
  assert.equal(response.evidence.mode,'withheld');
  for (const release of response.releases) {
    assert.equal(release.counts,null);
    assert.equal(release.result.status,'Unresolved');
    for (const run of release.result.runs) {
      assert.deepEqual(run.counts,{});
      assert.deepEqual(run.records,[]);
      assert.deepEqual(run.ledgerReads,[]);
      assert.ok(run.trace.every(event=>event.record===undefined && event.sources===undefined));
      assert.ok(run.trace.every(event=>['portal','endpoint'].includes(event.component)||event.operation==='Intent validated'));
      assert.ok(run.trace.some(event=>event.operation.includes('HTTP 200')));
    }
  }
});

test('obligation subset remains explicit and does not turn a job contradiction into a guarantee',()=>{
  const response=compareJudge({baseline:'A',candidate:'B',effects:['booking']});
  assert.deepEqual(response.executed.effects,['booking']);
  assert.equal(response.comparison.finding,'No alert');
  assert.equal(response.comparison.transitions.length,1);
  assert.equal(response.comparison.transitions[0].id,'booking');
});

test('judge parameters bounded and invalid inputs rejected, independent of client validation',()=>{
  for (const input of [null,[],true,'A',{baseline:null},{candidate:'K'},{schedule:'other'},
    {withhold:'false'},{effects:[]},{effects:['booking','booking']},{effects:['ticket']},
    {repeats:0},{repeats:4},{repeats:1.5},{workflow:'cooked'},{unexpected:42}])
    assert.throws(()=>validateJudgeParameters(input));
  assert.deepEqual(validateJudgeParameters({}),judgeMetadata().defaults);
});

test('actual web handlers route valid requests and reject malformed, cross-origin, oversized and wrong-type traffic',async()=>{
  assert.equal(compare.fetch,compareHandler);
  assert.equal(version.fetch,versionHandler);
  const exchange=await createJudgeRequest(judgeDefaults,judgeMetadata(),crypto.randomUUID(),1);
  const good=await compare.fetch(request(exchange));
  assert.equal(good.status,200);
  assert.equal((await good.json()).comparison.finding,'Regression');
  assert.equal(good.headers.get('cache-control'),'no-store');
  assert.equal((await compare.fetch(request({baseline:'ZZ'}))).status,400);
  assert.equal((await compare.fetch(request({},{origin:'https://else.example'}))).status,403);
  assert.equal((await compare.fetch(request(exchange,{origin:'https://judge.example'}))).status,200);
  assert.equal((await compare.fetch(request({},{'sec-fetch-site':'cross-site'}))).status,403);
  assert.equal((await compare.fetch(request({},{'content-type':'text/plain'}))).status,415);
  assert.equal((await compare.fetch(new Request('https://judge.example/api/compare',{method:'POST',
    headers:{'content-type':'application/json'},body:'{'}))).status,400);
  assert.equal((await compare.fetch(request({padding:'X'.repeat(9000)}))).status,413);
  assert.equal((await compare.fetch(new Request('https://judge.example/api/compare',{method:'DELETE'}))).status,405);
  const info=await compare.fetch(new Request('https://judge.example/api/compare'));
  assert.equal(info.status,200);
  const meta=await info.json();
  assert.equal(meta.recorded.recorded,true);
  assert.equal(meta.limits.liveCooked,false);
  assert.equal(meta.provenance.mode,'stateless-judge');
  assert.equal((await version.fetch(new Request('https://judge.example/api/version'))).status,200);
});

test('provenance never guesses source revision and respects Vercel Git identity',()=>{
  const sha='1234567890123456789012345678901234567890';
  assert.equal(judgeProvenance({}).sourceRevision,null);
  assert.equal(judgeProvenance({VERCEL:'1',VERCEL_GIT_COMMIT_SHA:'bad',ATC_SOURCE_REVISION:sha}).sourceRevision,null);
  assert.equal(judgeProvenance({VERCEL:'1',VERCEL_GIT_COMMIT_SHA:sha}).sourceRevision,sha);
  assert.equal(judgeProvenance({ATC_SOURCE_REVISION:sha}).sourceRevisionOrigin,'local-git');
});

test('public admission control rejects excess in-flight bodies and recovers after abort',async()=>{
  const controllers=Array.from({length:4},()=>new AbortController());
  const pending=controllers.map(controller=>compareHandler(new Request('https://judge.example/api/compare',{
    method:'POST',body:new ReadableStream(),signal:controller.signal,
    headers:{'content-type':'application/json'},duplex:'half'
  } as RequestInit)));
  const busy=await compareHandler(request({}));
  assert.equal(busy.status,429);
  assert.equal(busy.headers.get('retry-after'),'2');
  controllers.forEach(controller=>controller.abort());
  assert.deepEqual((await Promise.all(pending)).map(response=>response.status),[408,408,408,408]);
  const exchange=await createJudgeRequest(judgeDefaults,judgeMetadata(),crypto.randomUUID(),1);
  assert.equal((await compareHandler(request(exchange))).status,200);
});
