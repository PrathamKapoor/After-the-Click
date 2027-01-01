import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceDb, migrateWorkspaceDb } from '../src/platform/db.ts';
import { exportUserData } from '../src/platform/workspace.ts';

const actor = { user: { id: 'u-1', email: 'alice@example.com', name: 'Alice' }, session: { id: 's-1', expiresAt: '2027-01-01T00:00:00Z' } as any };

async function seedWorkspace(db: any) {
  const now = '2027-01-01T00:00:00Z';
  await db.insertInto('user').values({ id: 'u-1', name: 'Alice', email: 'alice@example.com', emailVerified: 1, image: null, createdAt: now, updatedAt: now }).execute();
  await db.insertInto('workspaces').values({ id: 'w-1', name: 'Alice workspace', kind: 'personal', owner_user_id: 'u-1', created_at: now }).execute();
  await db.insertInto('workspace_members').values({ workspace_id: 'w-1', user_id: 'u-1', role: 'owner', created_at: now }).execute();
  await db.insertInto('projects').values({ id: 'p-1', workspace_id: 'w-1', name: 'Project one', created_at: now }).execute();
  await db.insertInto('source_snapshots').values({
    id: 'snap-1', project_id: 'p-1', digest: 'digest-one', file_count: 3, byte_count: 1234,
    origin: 'upload', repository_ref: null, created_by: 'u-1', created_at: now
  }).execute();
  await db.insertInto('discovered_candidates').values({
    id: 'cand-1', snapshot_id: 'snap-1', kind: 'route', method: 'POST', path: '/bookings',
    file: 'server.js', line: 54, classification: 'static', engine: 'espree', detail: 'checkout intent', created_at: now
  }).execute();
  await db.insertInto('obligations').values({
    id: 'obl-1', project_id: 'p-1', snapshot_id: 'snap-1', kind: 'at_most_once',
    predicate: JSON.stringify({ effect: 'bookings', expectation: 'count_at_most_one' }),
    title: 'At most once: bookings', description: 'Repeating must not create a second booking.',
    entity: null, operation: '/bookings', required_evidence: 'rows', limitations: 'partial read',
    review_state: 'approved', reviewed_by: 'u-1', reviewed_at: now,
    revision_digest: 'digest-one', candidate_id: 'cand-1', logical_effect_id: 'lei-abc',
    created_at: now, updated_at: now
  }).execute();
  await db.insertInto('guidance_entries').values({
    id: 'guid-1', project_id: 'p-1', snapshot_id: 'snap-1', wording: 'Please try again.',
    source_file: 'server.js', source_line: 54, interaction: 'click', trigger_phrase: 'retry',
    classification: 'retry-wording', revision_digest: 'digest-one', created_at: now
  }).execute();
  await db.insertInto('reviewed_contracts').values({
    id: 'rc-1', project_id: 'p-1', title: 'Booking promise', promise_text: 'at most one booking',
    payload: '{}', digest: 'rc-digest', version: 1, state: 'approved', reviewed_by: 'u-1', reviewed_at: now,
    created_at: now, updated_at: now
  }).execute();
  await db.insertInto('investigations').values({
    id: 'inv-1', project_id: 'p-1', objective: 'Verify booking retry', status: 'complete',
    result: 'supported', created_by: 'u-1', created_at: now, updated_at: now
  }).execute();
  await db.insertInto('audit_events').values({
    id: 'aud-1', workspace_id: 'w-1', actor_user_id: 'u-1', action: 'obligations.approved',
    target: 'obl-1', detail: '{}', created_at: now
  }).execute();
}

test('ATC66-04: account export includes source and review records and reconciles counts', async () => {
  const { db } = createWorkspaceDb({ sqliteFile: ':memory:' });
  await migrateWorkspaceDb(db, 'sqlite');
  try {
    await seedWorkspace(db);
    const exported: any = await exportUserData(db, actor as any);
    assert.equal(exported.exportVersion, 1);
    assert.equal(exported.scope.tenant, 'u-1');
    assert.equal(exported.user.id, 'u-1');
    // Previously missing record classes are now present.
    assert.ok(Array.isArray(exported.sourceSnapshots) && exported.sourceSnapshots.length === 1);
    assert.ok(Array.isArray(exported.discoveredCandidates) && exported.discoveredCandidates.length === 1);
    assert.ok(Array.isArray(exported.obligations) && exported.obligations.length === 1);
    assert.ok(Array.isArray(exported.guidanceEntries) && exported.guidanceEntries.length === 1);
    const obligation = exported.obligations[0];
    assert.equal(obligation.review_state, 'approved');
    assert.equal(obligation.revision_digest, 'digest-one');
    assert.equal(obligation.candidate_id, 'cand-1');
    const guidance = exported.guidanceEntries[0];
    assert.equal(guidance.wording, 'Please try again.');
    // Counts reconcile by type against stored rows.
    assert.equal(exported.counts.byType.workspaces, 1);
    assert.equal(exported.counts.byType.projects, 1);
    assert.equal(exported.counts.byType.sourceSnapshots, 1);
    assert.equal(exported.counts.byType.discoveredCandidates, 1);
    assert.equal(exported.counts.byType.obligations, 1);
    assert.equal(exported.counts.byType.guidanceEntries, 1);
    assert.equal(exported.counts.byType.reviewedContracts, 1);
    assert.equal(exported.counts.byType.investigations, 1);
    assert.equal(exported.counts.byType.auditEvents, 1);
    assert.equal(exported.counts.total, 9);
    assert.equal(typeof exported.hashes.recordSetDigest, 'string');
    assert.equal(typeof exported.hashes.countsDigest, 'string');
    // Documented exclusions are present as a scope contract.
    assert.ok(Array.isArray(exported.scope.excluded));
    assert.ok(exported.scope.excluded.includes('credentials'));
  } finally {
    await db.destroy();
  }
});

test('ATC66-04: empty project exports without error and zero counts', async () => {
  const { db } = createWorkspaceDb({ sqliteFile: ':memory:' });
  await migrateWorkspaceDb(db, 'sqlite');
  try {
    const now = '2027-01-01T00:00:00Z';
    await db.insertInto('user').values({ id: 'u-2', name: 'Bob', email: 'bob@example.com', emailVerified: 1, image: null, createdAt: now, updatedAt: now }).execute();
    await db.insertInto('workspaces').values({ id: 'w-2', name: 'Bob workspace', kind: 'personal', owner_user_id: 'u-2', created_at: now }).execute();
    await db.insertInto('workspace_members').values({ workspace_id: 'w-2', user_id: 'u-2', role: 'owner', created_at: now }).execute();
    await db.insertInto('projects').values({ id: 'p-2', workspace_id: 'w-2', name: 'Empty project', created_at: now }).execute();
    const exported: any = await exportUserData(db, { user: { id: 'u-2', email: 'bob@example.com', name: 'Bob' }, session: { id: 's-2', expiresAt: now } as any });
    // Empty of snapshots/review data, but the workspace and project exist.
    assert.equal(exported.counts.byType.workspaces, 1);
    assert.equal(exported.counts.byType.projects, 1);
    assert.equal(exported.counts.byType.sourceSnapshots, 0);
    assert.equal(exported.counts.byType.discoveredCandidates, 0);
    assert.equal(exported.counts.byType.obligations, 0);
    assert.equal(exported.counts.byType.guidanceEntries, 0);
    assert.equal(exported.counts.total, 2);
    assert.equal(exported.obligations.length, 0);
    assert.equal(exported.guidanceEntries.length, 0);
  } finally {
    await db.destroy();
  }
});
