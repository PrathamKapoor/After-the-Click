import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/server.ts';
import { finished } from './test-client.ts';

const day = 86_400_000;
function client(url: string) {
  let cookie = '';
  const call = (path: string, data?: object) => fetch(url + path, {
    method: data ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined
  });
  return {
    call,
    async login(account: string) {
      const response = await call('/sessions', { account });
      assert.equal(response.status, 200);
      cookie = response.headers.get('set-cookie')!.split(';')[0];
      return response.json();
    }
  };
}
async function compare(user: ReturnType<typeof client>, marker: string) {
  const claimResponse = await user.call('/claims/confirm', { workflow: 'workshop', effects: ['booking', 'job'], schedules: ['saved'] });
  assert.equal(claimResponse.status, 201);
  const { id: claim } = await claimResponse.json();
  const submission = await user.call('/comparisons', { key: marker, claim, baseline: 'A', candidate: 'B', repeats: 1 });
  assert.equal(submission.status, 201);
  const { id } = await submission.json();
  const path = '/comparisons/' + id;
  return { path, result: await finished(() => user.call(path)) };
}
function counts(dir: string) {
  const db = new DatabaseSync(join(dir, 'workspace.sqlite'), { readOnly: true });
  try {
    return Object.fromEntries(['claims', 'comparisons', 'reviews'].map(table =>
      [table, db.prepare('SELECT COUNT(*) AS count FROM ' + table).get()!.count]));
  } finally { db.close(); }
}
function ledgers(dir: string) {
  return readdirSync(dir).filter(name => name.endsWith('.sqlite') && name !== 'workspace.sqlite');
}

test('24-hour expiry removes persisted metadata, managed ledgers and sidecars across restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-retention-'));
  let now = 1000;
  let app = createApp(dir, () => now);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const url = await app.listen();
  const engineer = client(url);
  await engineer.login('engineer');
  const comparison = await compare(engineer, 'retention-private-marker');
  const approval = await engineer.call(comparison.path + '/reviews', { text: 'Keep for up to one day.', evidence: comparison.result.reviewEvidence });
  assert.equal(approval.status, 201);
  const student = client(url);
  await student.login('student');
  const liveCase = await student.call('/cases', {});
  assert.equal(liveCase.status, 201);
  const portal = await engineer.call('/portal', { build: 'A', schedule: 'saved' });
  assert.equal(portal.status, 201);
  const { id: portalId } = await portal.json();
  const unrelated = randomUUID() + '.sqlite';
  writeFileSync(join(dir, unrelated), 'unmanaged');
  writeFileSync(join(dir, portalId + '.sqlite-journal'), 'simulated interrupted write sidecar');
  assert.equal(ledgers(dir).length, 5);
  assert.deepEqual(counts(dir), { claims: 1, comparisons: 1, reviews: 1 });
  now += day - 1;
  assert.equal((await engineer.call(comparison.path)).status, 200);
  const legacy = new DatabaseSync(join(dir, 'workspace.sqlite'));
  legacy.exec("DELETE FROM retained_ledgers WHERE kind='comparison'");
  legacy.close();
  await app.close();
  now += 1;
  app = createApp(dir, () => now);
  assert.deepEqual(ledgers(dir), [unrelated]);
  assert.ok(!readdirSync(dir).includes(portalId + '.sqlite-journal'));
  assert.deepEqual(counts(dir), { claims: 0, comparisons: 0, reviews: 0 });
  const restarted = client(await app.listen());
  await restarted.login('engineer');
  assert.equal((await restarted.call(comparison.path)).status, 404);
});

test('account reset deletes owned evidence, logout removes session portal, and another account survives', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-retention-reset-'));
  const app = createApp(dir, () => 1000);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const url = await app.listen();
  const engineer = client(url);
  const otherEngineer = client(url);
  const reviewer = client(url);
  await engineer.login('engineer');
  await otherEngineer.login('engineer');
  await reviewer.login('reviewer');
  const mine = await compare(engineer, 'only-mine');
  const theirs = await compare(reviewer, 'only-theirs');
  const { id: portalId } = await (await reviewer.call('/portal', { build: 'A', schedule: 'saved' })).json();
  assert.ok(ledgers(dir).includes(portalId + '.sqlite'));
  assert.equal((await reviewer.call('/logout', {})).status, 200);
  assert.ok(!ledgers(dir).includes(portalId + '.sqlite'));
  await reviewer.login('reviewer');
  assert.equal((await engineer.call('/reset', {})).status, 200);
  assert.equal((await engineer.call('/session')).status, 401);
  assert.equal((await otherEngineer.call('/session')).status, 401);
  assert.equal((await reviewer.call(theirs.path)).status, 200);
  assert.equal((await reviewer.call(mine.path)).status, 404);
  assert.equal(ledgers(dir).length, 2);
  assert.deepEqual(counts(dir), { claims: 1, comparisons: 1, reviews: 0 });
});

test('a live server expires managed ledgers and sessions at the deterministic boundary', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-retention-boundary-'));
  let now = 1000;
  const app = createApp(dir, () => now);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const user = client(await app.listen());
  await user.login('engineer');
  const comparison = await compare(user, 'live-boundary');
  now += day - 1;
  assert.equal((await user.call(comparison.path)).status, 200);
  assert.equal(ledgers(dir).length, 2);
  now++;
  assert.equal((await user.call(comparison.path)).status, 401);
  assert.equal(ledgers(dir).length, 0);
  assert.deepEqual(counts(dir), { claims: 0, comparisons: 0, reviews: 0 });
});

test('reset during a paused comparison cannot recreate removed ledgers', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-retention-active-'));
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const app = createApp(dir, () => 1000, async completed => {
    if (completed === 1) { paused.resolve(); await resume.promise; }
  });
  let closed = false;
  t.after(async () => {
    resume.resolve();
    if (!closed) await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const user = client(await app.listen());
  await user.login('engineer');
  const { id: claim } = await (await user.call('/claims/confirm', { workflow: 'workshop', effects: ['booking', 'job'], schedules: ['saved'] })).json();
  const { id } = await (await user.call('/comparisons', { key: 'active', claim, baseline: 'A', candidate: 'B', repeats: 1 })).json();
  await paused.promise;
  assert.equal(ledgers(dir).length, 1);
  assert.equal((await user.call('/reset', {})).status, 200);
  await user.login('engineer');
  assert.equal((await user.call('/comparisons/' + id)).status, 404);
  resume.resolve();
  await app.close();
  closed = true;
  assert.deepEqual(ledgers(dir), []);
  assert.deepEqual(counts(dir), { claims: 0, comparisons: 0, reviews: 0 });
});

test('distinct roles preserve declared evidence and approval scopes across restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'click-audience-'));
  let app = createApp(dir);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const url = await app.listen();
  const engineer = client(url);
  const reviewer = client(url);
  const support = client(url);
  const student = client(url);
  assert.deepEqual(await Promise.all([engineer.login('engineer'), reviewer.login('reviewer'), support.login('support'), student.login('student')]),
    [{ role: 'engineer' }, { role: 'reviewer' }, { role: 'support' }, { role: 'student' }]);
  const reviewerComparison = await compare(reviewer, 'reviewer-private-submission');
  const supportComparison = await compare(support, 'support-private-submission');
  const text = 'synthetic-private-review-marker';
  const evidence = reviewerComparison.result.reviewEvidence;
  assert.equal((await support.call(supportComparison.path + '/reviews', { text, evidence: supportComparison.result.reviewEvidence })).status, 403);
  const approval = await reviewer.call(reviewerComparison.path + '/reviews', { text, evidence });
  assert.equal(approval.status, 201);
  const { id: approvalId } = await approval.json();
  const db = new DatabaseSync(join(dir, 'workspace.sqlite'), { readOnly: true });
  let stored;
  try {
    const row = db.prepare('SELECT value FROM comparisons WHERE owner=?').get('support')!;
    stored = JSON.parse(String(row.value));
  } finally { db.close(); }
  const supportText = JSON.stringify(supportComparison.result);
  for (const run of [...stored.baseline.runs, ...stored.candidate.runs]) {
    assert.ok(!supportText.includes(run.id));
    for (const record of run.records) assert.ok(!supportText.includes(record.id));
  }
  assert.ok(!supportText.includes('support-private-submission'));
  for (const audience of [engineer, support, student]) {
    for (const suffix of ['', '/reviews', '/export']) {
      const response = await audience.call(reviewerComparison.path + suffix);
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(!(await response.text()).includes(text));
    }
  }
  await app.close();
  app = createApp(dir);
  const recovered = client(await app.listen());
  await recovered.login('reviewer');
  const { reviews } = await (await recovered.call(reviewerComparison.path + '/reviews')).json();
  assert.equal(reviews[0].id, approvalId);
  assert.equal(reviews[0].text, text);
  assert.equal(reviews[0].current, true);
  const report = await recovered.call(reviewerComparison.path + '/export');
  assert.equal(report.status, 200);
  assert.ok(!(await report.text()).includes(text));
});
