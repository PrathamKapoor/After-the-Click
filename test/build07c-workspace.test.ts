import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldToJob } from 'node:timers/promises';
import { createCookedWorkspace } from '../src/cooked-workspace.ts';
import { cookedCheckIds } from '../src/cooked-investigation-planner.ts';
import type { CookedCheckId } from '../src/cooked-investigation-planner.ts';
import { InputError } from '../src/contracts.ts';

const who = { account: 'engineer', role: 'engineer' };
const run = 'synthetic-run';

function fixture() {
  const db = new DatabaseSync(':memory:');
  const checked: CookedCheckId[] = [];
  let evidenceRevision = 0;
  const workspace = () => createCookedWorkspace(db, {
    source(session, id) {
      if (session.account !== who.account || id !== run) throw new InputError('record', 'unavailable', 404);
      return { reviewDigest: 'review', evidenceDigest: 'records', evidenceRevision, finding: 'No alert',
        availableChecks: cookedCheckIds, recommendations: [{ audience: 'Support', text: 'Check the individual pickup request.' }],
        binding: { obligations: [{ id: 'ticket', effect: 'ticket', predicate: 'exists', unit: 'tickets',
          value: 0, semanticVersion: '1', evidenceRequirements: ['cooked-sqlite-v1'] }] } };
    },
    inspect(_session, _run, checks) {
      checked.push(checks.at(-1)!);
      const supported = checks.includes('ticket-existence');
      const outcome = { id: 'ticket', effect: 'ticket', status: supported ? 'Supported in tested cases' as const : 'Unresolved' as const };
      return { outcomes: { baseline: [outcome], candidate: [outcome] }, finding: supported ? 'No alert' : 'Unresolved comparison',
        checks: checks.map(id => ({ id, available: true, summary: id === 'retry-scope' ? 'Retry matched.' : 'One scoped ticket observed.' })) };
    }
  });
  return { db, workspace, checked, changeEvidence() { evidenceRevision++; } };
}

async function settled(workspace: ReturnType<typeof createCookedWorkspace>, id: string) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const value = workspace.get(who, id);
    if (value.status !== 'running') return value;
    await yieldToJob();
  }
  assert.fail('Investigation did not stop');
}

test('Cooked investigation persists plans before performing checks and stops without redundant reads', async t => {
  const { db, workspace, checked } = fixture();
  const service = workspace();
  t.after(async () => { await service.close(); db.close(); });
  const known = service.start(who, run, { key: 'known', start: 'current' }, () => true);
  assert.equal(service.get(who, known.id).cost, 0);
  assert.deepEqual(checked, []);
  const input = { key: 'investigate', budget: 2, start: 'http-only' };
  const started = service.start(who, run, input, () => true);
  assert.deepEqual(service.start(who, run, input, () => true), started);
  assert.throws(() => service.start(who, run, { ...input, budget: 4 }, () => true), { status: 409 });
  await yieldToJob();
  assert.equal(service.get(who, started.id).events[0].kind, 'plan');
  assert.deepEqual(checked, []);
  const result = await settled(service, started.id);
  assert.equal(result.cost, 2);
  assert.equal(result.finding, 'No alert');
  assert.deepEqual(checked, ['retry-scope', 'ticket-existence']);
  assert.deepEqual(result.events.map(event => event.kind), ['plan', 'observation', 'plan', 'observation', 'stop']);
  assert.deepEqual(result.possibilities.map(item => item.possibleStatuses), [['Supported in tested cases'], ['Supported in tested cases']]);
  assert.throws(() => service.get({ account: 'reviewer', role: 'reviewer' }, started.id), { status: 404 });
});

test('Cooked checks can cancel, recover an interrupted plan and enforce the budget', async t => {
  const { db, workspace, checked } = fixture();
  let service = workspace();
  t.after(async () => { await service.close(); db.close(); });
  const cancelled = service.start(who, run, { key: 'cancel', budget: 10 }, () => true);
  await yieldToJob();
  assert.equal(service.cancel(who, cancelled.id).status, 'cancelled');
  assert.deepEqual(checked, []);
  const interrupted = service.start(who, run, { key: 'resume', budget: 1 }, () => true);
  await yieldToJob();
  await service.close();
  service = workspace();
  assert.equal(service.get(who, interrupted.id).status, 'interrupted');
  service.resume(who, interrupted.id, () => true);
  const result = await settled(service, interrupted.id);
  assert.equal(result.cost, 1);
  assert.match(result.reason, /budget/i);
  assert.deepEqual(checked, ['retry-scope']);
  assert.equal(result.events.filter(event => event.kind === 'plan').length, 1);
});

test('wording saves, locally approves and remains invalidated when evidence returns', async t => {
  const { db, workspace, changeEvidence } = fixture();
  const service = workspace();
  t.after(async () => { await service.close(); db.close(); });
  const audience = 'Support';
  const text = 'Verify the request before advising someone to retry.';
  assert.equal(service.wording(who, run).drafts[0].revision, null);
  assert.throws(() => service.wording(who, run, { action: 'approve', audience }), { status: 409 });
  const saved = service.wording(who, run, { action: 'save', audience, text }).drafts[0];
  const approval = { action: 'approve', audience, revision: saved.revision };
  assert.equal(service.wording(who, run, approval).drafts[0].approved, true);
  changeEvidence();
  assert.equal(service.wording(who, run).drafts[0].current, false);
  changeEvidence();
  const stale = service.wording(who, run).drafts[0];
  assert.equal(stale.text, text);
  assert.equal(stale.approved, false);
  assert.throws(() => service.wording(who, run, approval), { status: 409 });
  const amended = service.wording(who, run, { action: 'save', audience, text }).drafts[0];
  assert.notEqual(amended.revision, saved.revision);
  assert.equal(amended.approved, false);
});
