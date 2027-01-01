import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareObligations, selectVerdict, type ComparisonObligation } from '../src/platform/registry.ts';

const PREDICATE = JSON.stringify({ effect: 'bookings', expectation: 'count_at_most_one' });

function obligation(id: string, overrides?: Partial<ComparisonObligation>): ComparisonObligation {
  return {
    id,
    kind: 'at_most_once',
    title: 'At most once: bookings',
    predicate: PREDICATE,
    effectId: 'route:POST /bookings',
    operation: null,
    revisionDigest: 'a'.repeat(64),
    reviewState: 'approved',
    verdict: null,
    ...overrides
  };
}

test('comparison identity: same predicate with a different effect binding is an applicability change, not a match (Build 33A.1)', () => {
  const reference = [obligation('ref-1')];
  const candidate = [obligation('cand-1', { effectId: 'queue:confirmation-jobs' })];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'applicability_changed', 'same predicate text with a different effect must not match');
});

test('comparison identity: same predicate and effect with a different operation is an applicability change', () => {
  const reference = [obligation('ref-1', { operation: 'idempotent_retry' })];
  const candidate = [obligation('cand-1', { operation: 'duplicate_resource' })];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'applicability_changed');
});

test('comparison identity: duplicate candidate matches stay unresolved with a diagnostic (Build 33A.1)', () => {
  const reference = [obligation('ref-1')];
  const candidate = [
    obligation('cand-1', { verdict: 'supported' }),
    obligation('cand-2', { verdict: 'contradicted' })
  ];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'unresolved');
  assert.match(comparison.rows[0].ambiguity ?? '', /ambiguous/);
});

test('comparison identity: identical predicate, effect and operation DO match and transition', () => {
  const reference = [obligation('ref-1', { verdict: 'contradicted' })];
  const candidate = [obligation('cand-1', { revisionDigest: 'b'.repeat(64), verdict: 'supported' })];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'possible_fix');
});

test('verdict selection: the latest completed investigation wins deterministically; cancelled and failed never contribute (Build 33A.2)', () => {
  const investigations = [
    { id: 'inv-old', obligation_id: 'obl-1', verdict: 'contradicted', status: 'complete', created_at: '2026-01-01T00:00:00Z' },
    { id: 'inv-cancelled', obligation_id: 'obl-1', verdict: 'supported', status: 'cancelled', created_at: '2026-01-02T00:00:00Z' },
    { id: 'inv-failed', obligation_id: 'obl-1', verdict: 'supported', status: 'failed', created_at: '2026-01-03T00:00:00Z' },
    { id: 'inv-new', obligation_id: 'obl-1', verdict: 'supported', status: 'complete', created_at: '2026-01-04T00:00:00Z' }
  ];
  // Row order is deliberately not newest-first: arbitrary ordering must not
  // decide the verdict.
  investigations.reverse();
  const selected = selectVerdict(investigations as never);
  assert.equal(selected.get('obl-1')?.verdict, 'supported');
  assert.equal(selected.get('obl-1')?.investigationId, 'inv-new');
  // A tie on created_at breaks deterministically by id.
  const tied = [
    { id: 'inv-aaa', obligation_id: 'obl-2', verdict: 'contradicted', status: 'complete', created_at: '2026-01-05T00:00:00Z' },
    { id: 'inv-zzz', obligation_id: 'obl-2', verdict: 'supported', status: 'complete', created_at: '2026-01-05T00:00:00Z' }
  ];
  const tiedSelection = selectVerdict(tied as never);
  assert.equal(tiedSelection.get('obl-2')?.investigationId, 'inv-zzz', 'tie-break by id descending is deterministic');
});

test('comparison compatibility: identical revisions are a self-check and not a verified release comparison (Build 33A.4)', () => {
  // Enforced in compareProjectSnapshots; the unit contract here is that the
  // transition set never fabricates a release verdict from one revision.
  const same = [obligation('ref-1', { verdict: 'supported' })];
  const comparison = compareObligations(same, same.map(entry => ({ ...entry, id: 'cand-1' })));
  assert.equal(comparison.rows[0].transition, 'unchanged_supported');
});

test('source revision changes: obligations reviewed against an older revision change applicability (Build 33A.6)', () => {
  const reference = [obligation('ref-1', { revisionDigest: 'a'.repeat(64), verdict: 'supported' })];
  const candidate: ComparisonObligation[] = [];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'applicability_changed');
  assert.equal(comparison.rows[0].candidateState, null);
});

test('completed comparison refuses unequal or missing executed scope, even for equal predicate', () => {
  const reference = obligation('ref', {verdict:'supported',executionContext:'saved + sqlite'});
  for (const executionContext of ['prewrite + sqlite', null]) {
    const candidate = obligation('candidate', {verdict:'contradicted',executionContext});
    const result = compareObligations([reference],[candidate]);
    assert.equal(result.rows[0].transition, 'unresolved');
    assert.equal(result.compatible, false);
    assert.match(result.incompatibilityReason!, /context/);
  }
  const candidate = obligation('candidate',{verdict:'contradicted',executionContext:reference.executionContext});
  assert.equal(compareObligations([reference],[candidate]).rows[0].transition, 'newly_contradicted');
});

test('ATC66-01: comment-only re-import matches one-to-one on logical identity, not applicability change', () => {
  // Same business obligation re-imported into a new snapshot: same predicate
  // and operation, different snapshot-generated effectId. With a reviewed
  // logical identity established, must match one-to-one (unresolved when
  // verdicts are absent), never surface as applicability_changed.
  const sharedIdentity = 'lei-comment-only-same-predicate';
  const reference = [obligation('ref-1', { effectId: 'route:POST /bookings:v1', logicalEffectId: sharedIdentity, version: 1 })];
  const candidate = [obligation('cand-1', { effectId: 'route:POST /bookings:v2', revisionDigest: 'b'.repeat(64), logicalEffectId: sharedIdentity, version: 1 })];
  const comparison = compareObligations(reference, candidate);
  assert.equal(comparison.rows[0].transition, 'unresolved', 'same logical effect across revisions must match one-to-one');
  assert.equal(comparison.rows[0].candidateState, null);
  assert.equal(comparison.summary.applicability_changed, 0);
  assert.equal(comparison.coverage.matched, 1);
  assert.equal(comparison.coverage.coverageRatio, 1);
});

test('ATC66-02: empty revisions are insufficient coverage, never compatible', () => {
  const comparison = compareObligations([], []);
  assert.equal(comparison.compatible, false);
  assert.equal(comparison.coverage.applicable, 0);
  assert.equal(comparison.coverage.matched, 0);
  assert.equal(comparison.coverage.coverageRatio, 0);
  assert.match(comparison.incompatibilityReason ?? '', /insufficient coverage|zero reviewed/i);
});

test('execution context rejects malformed metadata and distinguishes schedules and collector authority', async () => {
  const {comparisonExecutionContext} = await import('../src/platform/registry.ts');
  const manifest = (scenario:string,authority='primary-record',revisionDigest='a',table='orders')=>JSON.stringify({revisionDigest,scenario,steps:[{argv:['node','/test/path'],producesEvidence:[{collector:'sqlite',authority,scope:'terminal durable read',uri:JSON.stringify({kind:'sqlite-readback-v1',file:'db-'+revisionDigest,table,idColumn:'id',correlationColumn:'key',operation:'POST /order',correlationKey:'run-'+revisionDigest,scriptSha256:revisionDigest})}]}]});
  assert.equal(comparisonExecutionContext('{}'),null);
  const context=comparisonExecutionContext(manifest('saved-lost'));
  assert.ok(context);
  assert.equal(context,comparisonExecutionContext(manifest('saved-lost','primary-record','b')));
  assert.notEqual(context,comparisonExecutionContext(manifest('native-503')));
  assert.notEqual(context,comparisonExecutionContext(manifest('saved-lost','telemetry')));
  assert.notEqual(context,comparisonExecutionContext(manifest('saved-lost','primary-record','a','other_table')));
});

test('comparison identifies PostgreSQL schema, fault mechanism and isolation changes but not revision-specific host paths', async()=>{
  const {comparisonExecutionContext}=await import('../src/platform/registry.ts');
  const pg=(schema='public',port=43123)=>({collector:'postgres',authority:'primary-record',scope:'scoped:pg',uri:JSON.stringify({kind:'postgres-readback-v1',collectorId:'pg',schema,table:'orders',idColumn:'id',correlationColumn:'key',operation:'POST /order',stateColumn:'state',port})});
  const http=(faultAdapter='runner-withhold-after-commit-v1')=>({collector:'http',authority:'response',scope:'response',uri:JSON.stringify({kind:'http-readback-v1',endpoint:'/order',operation:'POST /order',correlationField:'key',outcomeIdField:'id',scenario:'response-loss',faultAdapter})});
  const manifest=(collector:unknown, isolation?:Record<string,unknown>)=>JSON.stringify({scenario:'response-loss',steps:[{producesEvidence:[collector,http()]}],...(isolation?{isolation}:{})});
  const context=comparisonExecutionContext(manifest(pg()));
  assert.ok(context);assert.equal(context,comparisonExecutionContext(manifest(pg('public',43124))));
  assert.notEqual(context,comparisonExecutionContext(manifest(pg('different'))));
  assert.notEqual(context,comparisonExecutionContext(manifest(pg(),{mode:'container-required',image:'sha256:'+'a'.repeat(64),network:'none',sourceDir:'/other'})));
  const change=JSON.stringify({scenario:'response-loss',steps:[{producesEvidence:[pg(),http('fixture-precommit-reject-v1')]}]});
  assert.notEqual(context,comparisonExecutionContext(change));
  assert.equal(comparisonExecutionContext(manifest(pg(),{mode:'container-required',image:'mutable',network:'host'})),null);
});
