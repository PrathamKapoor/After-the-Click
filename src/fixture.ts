import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Manifest, Schedule } from './contracts.ts';
import { InputError, digest } from './contracts.ts';
import { eventSources, ledgerSource } from './source-evidence.ts';
import type { SourceReference } from './source-evidence.ts';

export type Trace = { schemaVersion: 1; run: string; workflow: string; revision: string; configDigest: string; logical: string;
  id: string; sequence: number; parent: string | null; attempt: number; attemptId: string; component: string;
  operation: string; at: number; observedAt: number; record?: string; sources?: SourceReference[] };
export type RecordRef = { id: string; effect: string; attempt: number };
export type LedgerRead = { effect: string; authority: 'sqlite-ledger'; observedAt: number; count: number;
  complete: boolean; revision: string; configDigest: string; recordIds?: string[]; source?: SourceReference };
export type RunEvidence = { id: string; workflow: string; revision: string; configDigest: string; schedule: Schedule; terminal: boolean;
  repetition?: number; inputKey?: string;
  screen: string; delivery: 'Unknown'; counts: Record<string, number>; records: RecordRef[]; trace: Trace[]; readEffects: string[];
  cutoff: number; ledgerReads: LedgerRead[] };

export class RegistrationRun {
  id: string;
  trace: Trace[] = [];
  manifest: Manifest;
  schedule: Schedule;
  owner: string;
  file: string;
  private time: () => number;
  private identity?: { key: string; payload: string; started: number };
  private attempts = 0;
  private screen = 'No response observed';
  private original: 'new' | 'paused' | 'committed' | 'stopped' = 'new';

  constructor(dir: string, manifest: Manifest, schedule: Schedule, owner: string, time = Date.now, id: string = randomUUID()) {
    this.id = id;
    this.manifest = manifest;
    this.schedule = schedule;
    this.owner = owner;
    this.time = time;
    this.file = dir + '/' + this.id + '.sqlite';
    const db = new DatabaseSync(this.file);
    try {
      db.exec('CREATE TABLE effects (id TEXT PRIMARY KEY, logical_id TEXT NOT NULL, effect TEXT NOT NULL, effect_key TEXT NOT NULL, attempt INTEGER NOT NULL, UNIQUE(effect, effect_key))');
    } finally { db.close(); }
  }
  private event(attempt: number, component: string, operation: string, record?: string) {
    const at = this.time();
    this.trace.push({ schemaVersion: 1, run: this.id, workflow: this.manifest.workflow, revision: this.manifest.revision,
      configDigest: this.manifest.configDigest, logical: this.id, attemptId: this.id + ':' + attempt,
      id: 'event-' + (this.trace.length + 1), sequence: this.trace.length + 1,
      parent: this.trace.at(-1)?.id ?? null, attempt, component, operation, at, observedAt: at, record,
      sources: eventSources(operation) });
  }
  private commit(attempt: number) {
    const db = new DatabaseSync(this.file);
    try {
      for (const effect of this.manifest.effects) {
        const effectKey = effect.dedupe === 'request' ? this.id : this.id + ':' + attempt;
        db.exec('BEGIN IMMEDIATE');
        try {
          const change = db.prepare('INSERT INTO effects VALUES (?, ?, ?, ?, ?) ON CONFLICT(effect,effect_key) DO NOTHING')
            .run(randomUUID(), this.id, effect.id, effectKey, attempt);
          const record = db.prepare('SELECT id FROM effects WHERE effect=? AND effect_key=?').get(effect.id, effectKey)!;
          db.exec('COMMIT');
          this.event(attempt, effect.id, change.changes ? 'Committed' : 'Reused durable record', String(record.id));
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }
    } finally { db.close(); }
    this.event(attempt, 'handler', 'Attempt committed');
  }
  submit(owner: string, key: string, payload: string) {
    if (owner !== this.owner) throw new InputError('run', 'unavailable', 404);
    if (this.identity && (key !== this.identity.key || payload !== this.identity.payload ||
      this.time() - this.identity.started > this.manifest.retryWindow || this.attempts !== 1)) {
      throw new InputError('retry', 'requires the same key and payload within the window, once', 409);
    }
    this.identity ??= { key, payload, started: this.time() };
    const attempt = ++this.attempts;
    this.event(attempt, 'portal', attempt === 1 ? 'Action selected' : 'Retry selected');
    this.event(attempt, 'endpoint', 'Request accepted');
    this.event(attempt, 'handler', 'Intent validated');
    if (attempt === 1) {
      if (this.schedule === 'saved') {
        this.commit(attempt);
        this.original = 'committed';
      } else if (this.schedule === 'closed') {
        this.original = 'stopped';
        this.event(1, 'handler', 'Attempt stopped before writes');
      } else {
        this.original = 'paused';
        this.event(1, 'handler', 'Barrier paused before writes');
      }
      this.event(1, 'portal', 'HTTP 504 · Request timed out');
      this.screen = 'Request timed out';
      return { status: 504, screen: 'Request timed out | Try Again' };
    }
    this.commit(2);
    this.event(2, 'portal', 'HTTP 200 · Request processed');
    this.screen = 'Request processed';
    if (this.original === 'paused') {
      this.event(1, 'handler', 'Barrier resumed after retry');
      if (this.schedule === 'late_save') {
        this.commit(1);
        this.original = 'committed';
      } else {
        this.original = 'stopped';
        this.event(1, 'handler', 'Attempt stopped before writes');
      }
    }
    return { status: 200, screen: 'Request processed' };
  }
  evidence(): RunEvidence {
    const db = new DatabaseSync(this.file, { readOnly: true });
    try {
      const rows = db.prepare('SELECT id, effect, attempt FROM effects WHERE logical_id=? ORDER BY rowid').all(this.id);
      const records = rows.map(row => ({ id: String(row.id), effect: String(row.effect), attempt: Number(row.attempt) }));
      const readEffects = this.manifest.effects.map(effect => effect.id);
      const counts = Object.fromEntries(readEffects.map(id => [id, new Set(records.filter(row => row.effect === id).map(row => row.id)).size]));
      const cutoff = this.time();
      const ledgerReads = readEffects.map(effect => ({ effect, count: counts[effect], authority: 'sqlite-ledger' as const,
        observedAt: cutoff, complete: true, revision: this.manifest.revision, configDigest: this.manifest.configDigest, source: ledgerSource() }));
      return { id: this.id, workflow: this.manifest.workflow, revision: this.manifest.revision,
        configDigest: this.manifest.configDigest, schedule: this.schedule, repetition:1,
        inputKey:digest({workflow:this.manifest.workflow,action:this.manifest.action}), terminal: this.screen === 'Request processed' && this.original !== 'paused',
        screen: this.screen, delivery: 'Unknown', counts, records,
        trace: [...this.trace], readEffects, cutoff, ledgerReads };
    } finally { db.close(); }
  }
  timeoutSnapshot() {
    const evidence = this.evidence();
    return { seat: evidence.counts[this.manifest.effects[0].id] > 0,
      job: evidence.counts[this.manifest.effects[1].id] > 0, pending: this.original === 'paused' };
  }
}
