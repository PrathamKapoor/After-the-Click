import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {manifests,guidance} from '../src/contracts.ts';
import type {Claim} from '../src/contracts.ts';
import {RegistrationRun} from '../src/fixture.ts';
import type {LedgerRead} from '../src/fixture.ts';
import {evaluate,compareObligations} from '../src/evaluate.ts';
import {evaluateExternalComparison} from '../src/external-comparisons.ts';

test('equivalent internal and external complete record observations agree for A, B and C',t=>{
  const dir=mkdtempSync(join(tmpdir(),'click-parity-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const claim:Claim={...guidance('workshop'),id:'guide',workflow:'workshop',requiredSchedules:['saved'],confirmedAt:0,reviewer:'test'};
  const hash='a'.repeat(64);
  const runs=new Map<string,ReturnType<RegistrationRun['evidence']>>();
  const verdicts=new Map<string,ReturnType<typeof evaluate>>();
  for(const build of ['A','B','C']) {
    const manifest=manifests.find(m=>m.workflow==='workshop'&&m.build===build)!;
    let tick=1;
    const run=new RegistrationRun(dir,manifest,'saved','owner',()=>tick++);
    run.submit('owner','key','payload'); run.submit('owner','key','payload');
    const evidence=run.evidence(); runs.set(build,evidence);
    verdicts.set(build,evaluate(claim,manifest,[evidence],1));
  }
  for(const [a,b] of [['A','B'],['B','C'],['C','B'],['C','A']]) {
    const side=(build:string)=>({revision:build,sourceDigest:hash,configDigest:hash,adapter:'adapter',
      cases:[{scenario:'saved',repetition:1,logicalRequest:'request-'+build,cutoffNs:'200',payloadDigest:hash,attempts:2}]});
    const external=evaluateExternalComparison({schemaVersion:1,project:'workshop',action:'register',policy:'demo',
      claim:{schemaVersion:1,id:'guide',revision:claim.revision,text:claim.text,audience:'student',trigger:'timeout',retryCount:1,
        retryWindowMs:60000,boundary:'terminal',confirmed:true,requiredCases:[{scenario:'saved',repetition:1}],clauses:claim.clauses},
      baseline:side(a),candidate:side(b)},'engineer',(release,item)=>({project:'workshop',action:'register',revision:release.revision,
      sourceDigest:hash,configDigest:hash,scenario:item.scenario,repetition:item.repetition,logicalRequest:item.logicalRequest,
      cutoffNs:'200',completedNs:'100',terminalAttempts:[1,2],intent:{owner:'owner',retryOwner:'owner',requestKey:'key',retryKey:'key',
        payloadDigest:hash,retryPayloadDigest:hash,firstNs:'20',retryNs:'30'},reads:['booking','job'].map(effect=>{
          const records=runs.get(release.revision)!.records.filter(r=>r.effect===effect).map(r=>r.id);
          return {effect,count:records.length,records,observedNs:'150',complete:true};
        })}));
    const project=(build:string)=>verdicts.get(build)!.clauses.map(c=>({id:c.effect,version:claim.revision,status:c.status,
      applicability:c.applicability}));
    const internal=compareObligations(project(a),project(b));
    assert.equal(external.finding,internal.finding);
    assert.deepEqual(external.transitions,internal.transitions);
    const evidence=structuredClone(runs.get(b)!);
    const booking=evidence.ledgerReads.find(read=>read.effect==='booking')!;
    evidence.ledgerReads.push({...booking,count:-1});
    const manifest=manifests.find(m=>m.workflow==='workshop'&&m.build===b)!;
    const malformed=evaluate(claim,manifest,[evidence],1);
    assert.equal(malformed.clauses.find(clause=>clause.effect==='booking')?.status,'Unresolved');
    assert.ok(malformed.evidenceDiagnostics.some(row=>row.effect==='booking'&&row.code==='invalid-count'));
  }
});

test('internal and external adapters retain split durable witnesses without inventing completeness', t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-partial-parity-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const claim: Claim = {...guidance('workshop'), id: 'guide', workflow: 'workshop',
    requiredSchedules: ['saved'], confirmedAt: 0, reviewer: 'test'};
  const manifest = manifests.find(m => m.workflow === 'workshop' && m.build === 'B')!;
  let tick = 1;
  const registration = new RegistrationRun(dir, manifest, 'saved', 'owner', () => tick++);
  registration.submit('owner', 'key', 'payload');
  registration.submit('owner', 'key', 'payload');
  const evidence = registration.evidence();
  const jobIds = evidence.records.filter(record => record.effect === 'job').map(record => record.id);
  const jobRead = evidence.ledgerReads.find(read => read.effect === 'job')!;
  const bookingRead = evidence.ledgerReads.find(read => read.effect === 'booking')!;
  const bookingIds = evidence.records.filter(record => record.effect === 'booking').map(record => record.id);
  const hash = 'a'.repeat(64);
  const cutoffNs = '1800000000000000200';
  const completedNs = '1800000000000000100';
  const observedNs = '1800000000000000150';
  const externalClaim = {schemaVersion: 1, id: 'guide', revision: claim.revision, text: claim.text,
    audience: 'student', trigger: 'timeout', retryCount: 1, retryWindowMs: 60_000, boundary: 'terminal',
    confirmed: true, requiredCases: [{scenario: 'saved', repetition: 1}], clauses: claim.clauses};
  const side = {revision: 'release-b', sourceDigest: hash, configDigest: hash, adapter: 'adapter',
    cases: [{scenario: 'saved', repetition: 1, logicalRequest: 'request-b', cutoffNs, payloadDigest: hash, attempts: 2}]};

  const check = (label: string, jobReads: (LedgerRead & {recordIds: string[]})[], status: string) => {
    const internal = evaluate(claim, manifest, [{...evidence, ledgerReads: [bookingRead, ...jobReads]}], 1);
    const external = evaluateExternalComparison({schemaVersion: 1, project: 'workshop', action: 'register', policy: 'demo',
      claim: externalClaim, baseline: side, candidate: side}, 'engineer', (release, item) => ({
      project: 'workshop', action: 'register', revision: release.revision, sourceDigest: hash, configDigest: hash,
      scenario: item.scenario, repetition: item.repetition, logicalRequest: item.logicalRequest,
      cutoffNs, completedNs, terminalAttempts: [1, 2], intent: {owner: 'owner', retryOwner: 'owner', requestKey: 'key',
        retryKey: 'key', payloadDigest: hash, retryPayloadDigest: hash, firstNs: '20', retryNs: '30'},
      reads: [{effect: 'booking', count: 1, records: bookingIds, observedNs, complete: true}, ...jobReads.map(read => ({
        effect: read.effect, count: read.count, records: read.recordIds,
        observedNs: read.observedAt === evidence.cutoff ? observedNs : '1800000000000000099', complete: read.complete
      }))]
    }));
    assert.deepEqual(internal.clauses.map(clause => clause.status), ['Supported in tested cases', status], label);
    assert.deepEqual(external.candidate.clauses.map(clause => clause.status), ['Supported in tested cases', status], label);
    if (status === 'Refuted') {
      const normalized = [...jobIds].sort();
      const job = internal.clauses.find(clause => clause.effect === 'job')!;
      assert.deepEqual(job.witnesses, [evidence.id], label);
      assert.deepEqual(job.recordWitnesses, [{runId: evidence.id, records: normalized}], label);
      assert.deepEqual(external.candidate.clauses[1].witnesses.map(row => row.records), [normalized], label);
    }
  };
  const [first, second] = jobIds.map(id => ({...jobRead, complete: false, count: 1, recordIds: [id]}));
  check('distinct partial observations', [second, first], 'Refuted');
  check('same business record observed twice', [first, first], 'Unresolved');
  check('duplicated IDs do not corroborate a reported count', [{...first, count: 2, recordIds: [jobIds[0], jobIds[0]]}], 'Unresolved');
  check('record-backed positive count requires matching records', [{...first, count: 2, recordIds: []}], 'Unresolved');
  check('complete observation conflicts with a distinct partial witness', [{...first, complete: true}, second], 'Unresolved');
  check('stale observation cannot corroborate a fresh record', [first, {...second, observedAt: 1}], 'Unresolved');

  const masked = {...first, complete: true};
  const verdict = evaluate(claim, manifest, [{...evidence, ledgerReads: [bookingRead, masked]}], 1);
  assert.equal(verdict.clauses.find(clause => clause.effect === 'job')?.status, 'Unresolved',
    'a complete read omitting a known internal record is inconsistent');
});
