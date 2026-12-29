import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RunEvidence } from './fixture.ts';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hex = /^[a-f0-9]{64}$/;
const MAX_LEDGER_BYTES = 8 * 1024 * 1024;
const MAX_MANAGED_RUNS = 24;

type Snapshot = { id: string; status: string; baseline?: {runs: RunEvidence[]}; candidate?: {runs: RunEvidence[]}; evidenceSeal?: EvidenceSeal };

export type IntegrityState = 'verified' | 'missing' | 'changed' | 'unavailable' | 'historical-only';
type InvalidState = Exclude<IntegrityState, 'verified'>;
export type EvidenceIntegrity = {state: IntegrityState; currentVerifiable: boolean; reason: string};
type Receipt = {runId: string; ledgerDigest: string; recordsDigest: string; evidenceDigest: string};
export type EvidenceSeal = {schemaVersion: 2; snapshotDigest: string; provenanceDigest: string; runs: Receipt[]; manifestDigest: string};

class IntegrityFault extends Error {
  state: InvalidState;
  constructor(state: InvalidState, reason: string) { super(reason); this.state = state; }
}

/** Canonical JSON: object ordering is immaterial; array ordering records evidence order. */
function canonicalDigest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, (item as Record<string,unknown>)[key]]))
      : item)).digest('hex');
}
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// These are the bundled inputs used by the local comparison and its evidence UI.
// Node supplies the comparison runtime; TypeScript is loaded by the server's
// source analysis module. This is a local change detector, not an attestation.
const provenanceFiles = ['src/server.ts','src/contracts.ts','src/fixture.ts','src/evaluate.ts',
  'src/evaluate-managed.ts','src/input-error.ts','src/obligations.ts','src/source-evidence.ts','src/evidence-integrity.ts','public/app.js',
  'package.json','package-lock.json','node_modules/typescript/package.json','node_modules/typescript/lib/typescript.js'];
function provenanceDigest() {
  const files = provenanceFiles.map(file => {
    const path = new URL('../' + file, import.meta.url);
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16 * 1024 * 1024 || !info.size)
      throw new Error('Unsafe provenance input');
    const bytes = readFileSync(path);
    if (bytes.length !== info.size) throw new Error('Changed provenance input');
    return [file,hash(bytes)];
  });
  return canonicalDigest({files,node:process.version});
}
// Prevent an edit after process startup from being mistaken for the code loaded
// in memory. An unavailable startup inventory cannot produce current evidence.
const startupProvenance = (() => { try { return provenanceDigest(); } catch { return null; } })();

function regularBytes(file: string) {
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_LEDGER_BYTES || info.size === 0) {
      throw new IntegrityFault('unavailable', 'A retained ledger is not a bounded regular file.');
    }
    const bytes = readFileSync(file);
    if (bytes.length !== info.size || bytes.length > MAX_LEDGER_BYTES) {
      throw new IntegrityFault('changed', 'A retained ledger changed during integrity verification.');
    }
    return bytes;
  } catch (error) {
    if (error instanceof IntegrityFault) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new IntegrityFault('missing','A retained ledger is missing.');
    throw new IntegrityFault('unavailable', 'A retained ledger cannot be read safely.');
  }
}

function requireNoSidecars(file: string) {
  for (const suffix of ['-wal','-journal','-shm']) {
    try { lstatSync(file + suffix); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new IntegrityFault('unavailable', 'A ledger sidecar cannot be inspected safely.');
    }
    throw new IntegrityFault('changed','A retained ledger has an unexpected SQLite sidecar.');
  }
}

function receipt(dir: string, run: RunEvidence): Receipt {
  if (!run || typeof run.id !== 'string' || !uuid.test(run.id) || !Array.isArray(run.records) || run.records.length > 100) {
    throw new IntegrityFault('changed', 'A captured run identity or record set is malformed.');
  }
  const file = resolve(dir, run.id + '.sqlite');
  requireNoSidecars(file);
  const before = hash(regularBytes(file));
  let rows;
  try {
    const db = new DatabaseSync(file,{readOnly:true});
    try {
      // All rows, not only the expected logical ID: unrelated inserted records are also integrity failures.
      rows = db.prepare('SELECT id, logical_id, effect, effect_key, attempt FROM effects ORDER BY rowid LIMIT 101').all();
    } finally { db.close(); }
  } catch {
    throw new IntegrityFault('unavailable', 'The retained ledger cannot be independently queried.');
  }
  requireNoSidecars(file);
  const after = hash(regularBytes(file));
  if (before !== after) throw new IntegrityFault('changed','A retained ledger changed during integrity verification.');
  const projection = rows.map(row=>({id:row.id,effect:row.effect,attempt:row.attempt}));
  if (rows.length > 100 || rows.some(row=>row.logical_id!==run.id) ||
      canonicalDigest(projection) !== canonicalDigest(run.records)) {
    throw new IntegrityFault('changed', 'Retained rows no longer match the captured record set.');
  }
  // Full file hash protects other column/schema changes; row evidence independently verifies the original observation.
  return {runId:run.id, ledgerDigest:after, recordsDigest:canonicalDigest(rows), evidenceDigest:canonicalDigest(run)};
}

/** Seal the exact snapshot, source/config references, readback metadata, trace, and each durable ledger. */
export function sealComparison(dir: string, snapshot: Snapshot): EvidenceSeal {
  if (snapshot.status!=='complete' || !Array.isArray(snapshot.baseline?.runs) || !Array.isArray(snapshot.candidate?.runs))
    throw new IntegrityFault('changed','Comparison snapshot is incomplete.');
  const runs=[...snapshot.baseline.runs,...snapshot.candidate.runs];
  if (!runs.length || runs.length > MAX_MANAGED_RUNS || new Set(runs.map(run=>run?.id)).size!==runs.length)
    throw new IntegrityFault('changed','Captured run identities are missing or duplicated.');
  const { evidenceSeal: _seal, ...body } = snapshot;
  let provenance: string;
  try { provenance=provenanceDigest(); } catch { throw new IntegrityFault('unavailable','Current source or configuration cannot be inspected.'); }
  if (!startupProvenance || provenance!==startupProvenance)
    throw new IntegrityFault('changed','Current source or configuration differs from the loaded process.');
  const material={schemaVersion:2 as const,snapshotDigest:canonicalDigest(body),provenanceDigest:provenance,runs:runs.map(run=>receipt(dir,run))};
  return {...material,manifestDigest:canonicalDigest(material)};
}

const invalid = (state: InvalidState, reason: string): EvidenceIntegrity => ({state,currentVerifiable:false,reason});
export function verifyComparison(dir:string,snapshot: Snapshot): EvidenceIntegrity {
  if (snapshot.status!=='complete' || !snapshot.evidenceSeal)
    return invalid('historical-only','No integrity seal was recorded for this historical or incomplete comparison. Rerun to verify.');
  const seal = snapshot.evidenceSeal;
  const {evidenceSeal: _seal,...body}=snapshot;
  const {manifestDigest,...material}=seal;
  if(seal.schemaVersion!==2) return invalid('historical-only','This historical seal does not establish current source provenance. Rerun to verify.');
  if(typeof manifestDigest!=='string' || !hex.test(manifestDigest) ||
    seal.snapshotDigest!==canonicalDigest(body) || manifestDigest!==canonicalDigest(material))
    return invalid('changed','Comparison snapshot or integrity manifest has changed. Rerun to verify.');
  try {
    const actual = sealComparison(dir,snapshot);
    if (actual.manifestDigest!==seal.manifestDigest) return invalid('changed','The retained ledger or evidence manifest has changed. Rerun to verify.');
    return {state:'verified',currentVerifiable:true,reason:'Retained SQLite files and records match the captured evidence manifest.'};
  } catch (error) {
    if (error instanceof IntegrityFault) return invalid(error.state,error.message+' Rerun to verify.');
    return invalid('unavailable','Retained evidence cannot be verified safely. Rerun to verify.');
  }
}

/** Preserve first observed integrity fault. Restoration of bytes cannot silently revive an invalidated approval. */
export function comparisonIntegrityStore(dir:string,db:DatabaseSync,clock:()=>number) {
  db.exec('CREATE TABLE IF NOT EXISTS comparison_integrity_incidents (comparison TEXT PRIMARY KEY, value TEXT NOT NULL, observed INTEGER NOT NULL)');
  const prior = db.prepare('SELECT value FROM comparison_integrity_incidents WHERE comparison=?');
  const record = db.prepare('INSERT OR IGNORE INTO comparison_integrity_incidents VALUES (?,?,?)');
  return (snapshot: Snapshot): EvidenceIntegrity => {
    if(snapshot.status!=='complete')return verifyComparison(dir,snapshot);
    const existing=prior.get(snapshot.id);
    if(existing)return JSON.parse(String(existing.value));
    const state=verifyComparison(dir,snapshot);
    if(!state.currentVerifiable)record.run(snapshot.id,JSON.stringify(state),clock());
    return state;
  };
}
