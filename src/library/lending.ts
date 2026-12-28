import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InputError, digest } from '../contracts.ts';
import type { Manifest, Schedule } from '../contracts.ts';
import type { RunEvidence, Trace } from '../fixture.ts';
import { enqueuePickup, initialiseLibrary, readLibraryEvidence, reserveCopy } from './storage.ts';

type Original = 'fresh' | 'waiting' | 'committed' | 'stopped';

export class LibraryReservation {
  private readonly id = randomUUID();
  private readonly manifest: Manifest;
  private readonly schedule: Schedule;
  private readonly clock: () => number;
  private readonly trace: Trace[] = [];
  private readonly pickupPerAttempt: boolean;
  readonly ledger: string;
  private original: Original = 'fresh';
  private identity?: { key: string; item: string; start: number };
  private retried = false;

  constructor(dir: string, manifest: Manifest, schedule: Schedule, clock = Date.now) {
    if (manifest.workflow !== 'library-reservation') throw new Error('Library fixture manifest required');
    this.manifest = manifest;
    this.schedule = schedule;
    this.clock = clock;
    this.ledger = join(dir, 'library-' + this.id + '.sqlite');
    this.pickupPerAttempt = manifest.effects.find(effect => effect.id === 'pickup')?.dedupe === 'attempt';
    initialiseLibrary(this.ledger);
  }

  submit(item: string, key: string) {
    const initial = this.identity;
    const now = this.clock();
    if (initial && (initial.key !== key || initial.item !== item || this.retried || now - initial.start > this.manifest.retryWindow)) {
      throw new InputError('retry', 'requires one retry with the original item and request key', 409);
    }
    if (item !== 'demo-book') throw new InputError('item', 'unknown synthetic book', 404);
    const attempt = initial ? 2 : 1;
    this.event(attempt, 'reservation-route', 'Reservation request received');
    if (!initial) {
      this.identity = { item, key, start: now };
      if (this.schedule === 'saved') this.hold(item, attempt);
      else if (this.schedule === 'closed') this.stopOriginal();
      else {
        this.original = 'waiting';
        this.event(attempt, 'lending', 'Reservation waiting before inventory check');
      }
      this.event(attempt, 'reservation-route', 'Receipt timed out');
      return { status: 504, message: 'Reservation receipt timed out' };
    }
    this.retried = true;
    this.hold(item, attempt);
    this.event(attempt, 'reservation-route', 'Reservation receipt returned');
    if (this.original === 'waiting') {
      this.event(1, 'lending', 'Reservation resumed');
      if (this.schedule === 'late_save') this.hold(item, 1);
      else this.stopOriginal();
    }
    return { status: 200, message: 'Reservation processed' };
  }

  evidence(): RunEvidence {
    const records = readLibraryEvidence(this.ledger, this.id);
    const readEffects = this.manifest.effects.map(effect => effect.id);
    const counts = Object.fromEntries(readEffects.map(effect => [effect, records.filter(record => record.effect === effect).length]));
    const cutoff = this.clock();
    const { workflow, revision, configDigest } = this.manifest;
    const terminal = this.retried && (this.original === 'committed' || this.original === 'stopped');
    return {
      id: this.id, workflow, revision, configDigest, schedule: this.schedule, repetition:1,
      inputKey:digest({workflow,action:this.manifest.action}), terminal,
      screen: this.retried ? 'Reservation processed' : 'Reservation receipt timed out', delivery: 'Unknown',
      counts, records, trace: [...this.trace], readEffects, cutoff,
      ledgerReads: readEffects.map(effect => ({
        effect, authority: 'sqlite-ledger', observedAt: cutoff,
        count: counts[effect], complete: true, revision, configDigest
      }))
    };
  }

  private hold(item: string, attempt: number) {
    const reservation = reserveCopy(this.ledger, this.id, item, attempt);
    this.event(attempt, 'reservation', reservation.created ? 'Inventory held and reservation stored' : 'Reservation reused', reservation.id);
    const dispatchKey = this.pickupPerAttempt ? reservation.id + ':' + attempt : reservation.id;
    const notice = enqueuePickup(this.ledger, reservation.id, dispatchKey, attempt);
    this.event(attempt, 'pickup', notice.created ? 'Pickup notice queued' : 'Queued notice reused', notice.id);
    this.event(attempt, 'lending', 'Attempt committed');
    if (attempt === 1) this.original = 'committed';
  }

  private stopOriginal() {
    this.original = 'stopped';
    this.event(1, 'lending', 'Attempt stopped before writes');
  }

  private event(attempt: number, component: string, operation: string, record?: string) {
    const sequence = this.trace.length + 1;
    const at = this.clock();
    this.trace.push({
      schemaVersion: 1, id: 'library-event-' + sequence, run: this.id, logical: this.id,
      workflow: this.manifest.workflow, revision: this.manifest.revision, configDigest: this.manifest.configDigest,
      attempt, attemptId: this.id + ':' + attempt, sequence, parent: this.trace.at(-1)?.id ?? null,
      component, operation, at, observedAt: at, record
    });
  }
}
