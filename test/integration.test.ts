import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.ts';
import { finished } from './test-client.ts';

test('saved response loss exposes only the extra confirmation job in B', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'after-click-'));
  const app = createApp(dir);
  try {
    const url = await app.listen();
    const post = (route: string, body: object, cookie = '') => fetch(url + route, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body)
    });
    const login = await post('/sessions', { account: 'engineer' });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    for (const build of ['A', 'B']) {
      const start = await post('/portal', { build, schedule: 'saved' }, cookie);
      const { id } = await start.json();
      const intent = { key: 'integration-key', payload: 'workshop-26' };
      const first = await post('/register/' + id, intent, cookie);
      assert.equal(first.status, 504);
      assert.equal((await first.json()).screen, 'Request timed out | Try Again');
      const retry = await post('/register/' + id, intent, cookie);
      assert.equal(retry.status, 200);
      assert.equal((await retry.json()).screen, 'Request processed');
      const db = new DatabaseSync(join(dir, id + '.sqlite'), { readOnly: true });
      try {
        assert.equal(db.prepare("SELECT count(*) AS n FROM effects WHERE effect='booking'").get()!.n, 1);
        assert.equal(db.prepare("SELECT count(*) AS n FROM effects WHERE effect='job'").get()!.n, build === 'A' ? 1 : 2);
      } finally { db.close(); }
    }
    const claim = await post('/claims/confirm', { workflow: 'workshop', effects: ['booking', 'job'], schedules: ['saved'] }, cookie);
    const comparison = await post('/comparisons', {
      baseline: 'A', candidate: 'B', claim: (await claim.json()).id, key: 'test-submission', schedules: ['saved'], repeats: 1
    }, cookie);
    assert.equal(comparison.status, 201);
    const { id } = await comparison.json();
    const result = await finished(() => fetch(url + '/comparisons/' + id, { headers: { cookie } }));
    assert.equal(result.finding, 'Regression');
    assert.deepEqual(result.candidate.clauses.map((c: { status: string }) => c.status), ['Supported in tested cases', 'Refuted']);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
