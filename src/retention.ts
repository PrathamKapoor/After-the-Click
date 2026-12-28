import { randomUUID } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export const retentionMs = 86_400_000;
const sweepInterval = 60_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
type LedgerKind = 'portal' | 'case' | 'comparison';

export function retention(dir: string, db: DatabaseSync, clock: () => number) {
  const root = resolve(dir);
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS retained_ledgers (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL,
      link TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS retained_ledgers_expiry ON retained_ledgers(expires);`);
  const register = db.prepare('INSERT INTO retained_ledgers (id, kind, owner, link, expires) VALUES (?,?,?,?,?)');
  const adopt = db.prepare('INSERT OR IGNORE INTO retained_ledgers (id, kind, owner, link, expires) VALUES (?,\'comparison\',?,?,?)');
  // Older completed comparisons attest exactly which files this workspace created.
  const legacy = db.prepare(`SELECT c.id AS comparison_id, c.owner, c.expires, json_extract(runs.value, '$.id') AS run_id
    FROM comparisons c, json_each(c.value, '$.baseline.runs') runs
    UNION ALL
    SELECT c.id, c.owner, c.expires, json_extract(runs.value, '$.id')
    FROM comparisons c, json_each(c.value, '$.candidate.runs') runs`).all();
  for (const row of legacy) {
    if (typeof row.run_id === 'string' && uuid.test(row.run_id)) adopt.run(row.run_id, row.owner, row.comparison_id, row.expires);
  }

  const expireComparisons = db.prepare('DELETE FROM comparisons WHERE expires<=?');
  const deleteOrphanReviews = db.prepare('DELETE FROM reviews WHERE NOT EXISTS (SELECT 1 FROM comparisons WHERE comparisons.id=reviews.comparison)');
  const deleteOrphanIncidents = db.prepare('DELETE FROM comparison_integrity_incidents WHERE NOT EXISTS (SELECT 1 FROM comparisons WHERE comparisons.id=comparison_integrity_incidents.comparison)');
  const expireClaims = db.prepare('DELETE FROM claims WHERE expires<=?');
  const expiredLedgers = db.prepare('SELECT id FROM retained_ledgers WHERE expires<=?');
  const futureExpiry = db.prepare(`SELECT MIN(deadline) AS deadline FROM (
    SELECT MIN(expires) AS deadline FROM claims WHERE expires>?
    UNION ALL SELECT MIN(expires) FROM comparisons WHERE expires>?
    UNION ALL SELECT MIN(expires) FROM retained_ledgers WHERE expires>?
  )`);
  const forgetLedger = db.prepare('DELETE FROM retained_ledgers WHERE id=?');
  const expirePortal = db.prepare("UPDATE retained_ledgers SET expires=? WHERE kind='portal' AND link=?");
  const expireOwner = db.prepare('UPDATE retained_ledgers SET expires=? WHERE owner=?');
  const resetComparisons = db.prepare('DELETE FROM comparisons WHERE owner=?');
  const resetClaims = db.prepare('DELETE FROM claims WHERE owner=?');
  let nextSweep = -Infinity;

  function transaction(work: () => void) {
    db.exec('BEGIN IMMEDIATE');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function removeFiles(now: number) {
    for (const { id } of expiredLedgers.all(now)) {
      if (typeof id !== 'string' || !uuid.test(id)) continue;
      function remove(suffix: string) {
        try { unlinkSync(resolve(root, id + suffix)); return true; }
        catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
      }
      if (!remove('.sqlite')) continue;
      let retry = false;
      for (const suffix of ['.sqlite-journal', '.sqlite-wal', '.sqlite-shm']) if (!remove(suffix)) retry = true;
      if (!retry) forgetLedger.run(id);
    }
  }

  function sweep() {
    const now = clock();
    if (now < nextSweep) return;
    transaction(() => {
      expireComparisons.run(now);
      deleteOrphanReviews.run();
      deleteOrphanIncidents.run();
      expireClaims.run(now);
    });
    removeFiles(now);
    const deadline = futureExpiry.get(now, now, now)?.deadline;
    nextSweep = Math.min(now + sweepInterval, typeof deadline === 'number' ? deadline : Infinity);
  }

  sweep();
  return {
    sweep,
    trackExpiry(expires: number) { nextSweep = Math.min(nextSweep, expires); },
    reserve(kind: LedgerKind, owner: string, link: string, expires: number) {
      const id = randomUUID();
      register.run(id, kind, owner, link, expires);
      nextSweep = Math.min(nextSweep, expires);
      return id;
    },
    closePortal(token: string) {
      const now = clock();
      if (expirePortal.run(now, token).changes) removeFiles(now);
    },
    resetAccount(owner: string) {
      const now = clock();
      transaction(() => {
        resetComparisons.run(owner);
        deleteOrphanReviews.run();
      deleteOrphanIncidents.run();
        resetClaims.run(owner);
        expireOwner.run(now, owner);
      });
      removeFiles(now);
    }
  };
}
