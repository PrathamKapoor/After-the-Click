import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { RecordRef } from '../fixture.ts';

export function initialiseLibrary(file: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE inventory (item TEXT PRIMARY KEY, available INTEGER NOT NULL CHECK(available>=0));
      CREATE TABLE reservations (id TEXT PRIMARY KEY, item TEXT NOT NULL REFERENCES inventory(item),
        intent TEXT NOT NULL UNIQUE, attempt INTEGER NOT NULL);
      CREATE TABLE pickup_queue (id TEXT PRIMARY KEY, reservation_id TEXT NOT NULL REFERENCES reservations(id),
        dispatch_key TEXT NOT NULL UNIQUE, attempt INTEGER NOT NULL);
      INSERT INTO inventory VALUES ('demo-book', 2);`);
  } finally { db.close(); }
}

function transaction<T>(file: string, write: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;');
    try {
      const value = write(db);
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally { db.close(); }
}

export function reserveCopy(file: string, intent: string, item: string, attempt: number) {
  return transaction(file, db => {
    const existing = db.prepare('SELECT id FROM reservations WHERE intent=?').get(intent);
    if (existing) return { id: String(existing.id), created: false };
    const stock = db.prepare('UPDATE inventory SET available=available-1 WHERE item=? AND available>0').run(item);
    if (!stock.changes) throw new Error('Library fixture inventory exhausted');
    const id = randomUUID();
    db.prepare('INSERT INTO reservations (id,item,intent,attempt) VALUES (?,?,?,?)').run(id,item,intent,attempt);
    return { id, created: true };
  });
}

export function enqueuePickup(file: string, reservation: string, dispatchKey: string, attempt: number) {
  return transaction(file, db => {
    const existing = db.prepare('SELECT id FROM pickup_queue WHERE dispatch_key=?').get(dispatchKey);
    if (existing) return { id: String(existing.id), created: false };
    const id = randomUUID();
    db.prepare('INSERT INTO pickup_queue (id,reservation_id,dispatch_key,attempt) VALUES (?,?,?,?)')
      .run(id,reservation,dispatchKey,attempt);
    return { id, created: true };
  });
}

export function readLibraryEvidence(file: string, intent: string): RecordRef[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const reservations = db.prepare('SELECT id,attempt FROM reservations WHERE intent=?').all(intent);
    const notices = db.prepare(`SELECT q.id,q.attempt FROM pickup_queue q
      JOIN reservations r ON r.id=q.reservation_id WHERE r.intent=? ORDER BY q.rowid`).all(intent);
    return [
      ...reservations.map(row => ({ id: String(row.id), attempt: Number(row.attempt), effect: 'reservation' })),
      ...notices.map(row => ({ id: String(row.id), attempt: Number(row.attempt), effect: 'pickup' }))
    ];
  } finally { db.close(); }
}
