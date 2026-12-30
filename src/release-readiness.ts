/** Public capability probes: no customer DB, secrets, paths or credentials.
 * Readiness tests the actual disposable storage used by Workshop, not hosted
 * auth or the persistent runner. Liveness never implies readiness. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { judgeProvenance } from './judge-stateless.ts';

export function probeDisposableStorage(root = tmpdir()): boolean {
  let directory: string | undefined;
  let db: DatabaseSync | undefined;
  let reader: DatabaseSync | undefined;
  let ok = false;
  try {
    directory = mkdtempSync(join(root, 'atc-ready-'));
    const file = join(directory, 'probe.sqlite');
    db = new DatabaseSync(file);
    const receipt = randomUUID();
    db.exec('CREATE TABLE probe (receipt TEXT NOT NULL)');
    db.prepare('INSERT INTO probe VALUES (?)').run(receipt);
    db.close(); db = undefined;
    reader = new DatabaseSync(file, { readOnly: true });
    ok = reader.prepare('SELECT receipt FROM probe').get()?.receipt === receipt;
  } catch { ok = false; }
  finally {
    try { reader?.close(); db?.close(); }
    catch { ok = false; }
    if (directory) {
      try { rmSync(directory, { recursive: true, force: true }); }
      catch { ok = false; }
    }
  }
  return ok;
}

const responseHeaders = { 'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
function reply(body: object, status = 200, extra: Record<string,string> = {}) {
  return new Response(JSON.stringify(body), {status, headers:{...responseHeaders, ...extra}});
}
export function healthHandler(request: Request) {
  return request.method === 'GET'
    ? reply({status:'alive',scope:'stateless-workshop'})
    : reply({error:'Method not allowed'},405,{allow:'GET'});
}

export function makeReadyHandler(probe: () => boolean = probeDisposableStorage, now = () => performance.now()) {
  // Cache for at most five seconds per runtime instance to bound public probe work.
  // Never use this result as a persistent or external database health signal.
  let cached: { checkedAt: number; storage: boolean } | undefined;
  return function readyHandler(request: Request) {
    if (request.method !== 'GET') return reply({error:'Method not allowed'},405,{allow:'GET'});
    const time = now();
    if (!cached || time < cached.checkedAt || time - cached.checkedAt >= 5000) {
      let storage = false;
      try { storage = probe(); } catch { /* fail closed; omit internal errors */ }
      cached = {checkedAt:time, storage};
    }
    const provenance = judgeProvenance();
    return reply({status:cached.storage ? 'ready' : 'not-ready', scope:'stateless-workshop',
      checks:{disposableStorage:cached.storage?'passed':'failed',
        sourceRevision:provenance.sourceRevision?'reported':'unavailable'},
      sourceRevision:provenance.sourceRevision,
      revisionOrigin:provenance.sourceRevisionOrigin,
      persistentRunner:'not-hosted', hostedAuth:'not-checked',
      maxProbeAgeMs:5000}, cached.storage?200:503);
  };
}
export const readyHandler = makeReadyHandler();

/** Monotonic, bounded per-process admission; no client-controlled identity.
 * This is not a fleet-wide limit. Deployments need external quota enforcement
 * before treating a public compute endpoint as resilient to abuse. */
export function createAdmissionBudget(capacity:number, windowMs:number, now=()=>performance.now()) {
  if (!Number.isInteger(capacity)||capacity<1||!Number.isFinite(windowMs)||windowMs<=0) throw new Error('Invalid admission configuration');
  let tokens=capacity, previous=now();
  return {
    take() {
      const time=now();
      const elapsed=Math.max(0,time-previous);
      previous=Math.max(previous,time);
      tokens=Math.min(capacity,tokens+elapsed*capacity/windowMs);
      if (tokens<1) return false;
      tokens-=1;return true;
    }
  };
}
