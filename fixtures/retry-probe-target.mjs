#!/usr/bin/env node
// Campaign · generic retry-probe demonstration target.
//
// A small, deterministic HTTP application backed by SQLite. The runner
// executes it with --correlation-key; it performs two HTTP attempts against
// itself carrying the SAME idempotency key, with an injected response-loss
// fault after the first commit (simulating the classic "did my request
// commit?" retry scenario), then emits structured evidence:
//   - sqlite rows (primary-record readback of the durable store)
//   - http attempt observations (responses only, never proof of durability)
// Nothing in this file is specific to After the Click's evaluation logic;
// the app models an ordinary booking endpoint. Evidence is printed as JSON
// on stdout for the runner's collector declarations to pick up.
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const correlationKeyIndex = process.argv.indexOf('--correlation-key');
const correlationKey = correlationKeyIndex > -1 ? process.argv[correlationKeyIndex + 1] : 'probe-' + Date.now();
const workDir = process.env.ATC_WORK_DIR ?? mkdtempSync(join(tmpdir(), 'atc-probe-'));
const db = new DatabaseSync(join(workDir, 'probe.db'));

db.exec(`create table if not exists bookings (
  id text primary key,
  correlation_key text not null,
  status text not null,
  created_at text not null
)`);

const server = createServer((request, response) => {
  let body = '';
  request.on('data', chunk => { body += chunk; });
  request.on('end', () => {
    if (request.method === 'POST' && request.url === '/bookings') {
      const key = request.headers['idempotency-key'] ?? correlationKey;
      // --behavior duplicate disables the idempotency check: every attempt
      // inserts a fresh row, modelling the defect class After the Click hunts.
      const dedupeEnabled = !process.argv.includes('--behavior') || !process.argv.includes('duplicate');
      const existing = dedupeEnabled ? db.prepare('select id, status from bookings where correlation_key = ?').get(key) : undefined;
      if (existing) {
        // Idempotent path: return the original outcome.
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ bookingId: existing.id, status: existing.status, idempotentReplay: true }));
        return;
      }
      const id = 'bk-' + Math.random().toString(36).slice(2, 10);
      db.prepare('insert into bookings (id, correlation_key, status, created_at) values (?, ?, ?, ?)')
        .run(id, key, 'confirmed', new Date().toISOString());
      // Fault injection: drop the response after commit (uncertain client outcome).
      if (request.headers['x-inject-response-loss'] === '1') {
        response.destroy();
        return;
      }
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ bookingId: id, status: 'confirmed' }));
      return;
    }
    if (request.method === 'GET' && request.url === '/bookings') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(db.prepare('select id, correlation_key, status from bookings').all()));
      return;
    }
    response.writeHead(404);
    response.end('{"error":"not-found"}');
  });
});

server.listen(0, '127.0.0.1', async () => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const attempts = [];
  const attemptsMeta = [];
  // Attempt 1: commit then lose the response (client outcome unknown).
  const first = await fetch('http://127.0.0.1:' + port + '/bookings', {
    method: 'POST', headers: { 'idempotency-key': correlationKey, 'x-inject-response-loss': '1' }
  }).catch(error => ({ failed: true, message: String(error.message ?? error) }));
  attemptsMeta.push({ attempt: 1, outcome: 'response-lost-after-commit' });
  // Attempt 2: the retry, same key.
  const second = await fetch('http://127.0.0.1:' + port + '/bookings', {
    method: 'POST', headers: { 'idempotency-key': correlationKey }
  });
  const secondBody = await second.json();
  attemptsMeta.push({ attempt: 2, status: second.status, idempotentReplay: Boolean(secondBody.idempotentReplay) });
  attempts.push({ attempt: 1, observed: 'connection-destroyed' }, { attempt: 2, status: second.status });
  const rows = db.prepare('select id, correlation_key, status, created_at from bookings').all();
  server.close();
  db.close();
  if (!process.env.ATC_WORK_DIR) try { rmSync(workDir, { recursive: true, force: true }); } catch { /* best effort */ }
  process.stdout.write(JSON.stringify({
    scenario: 'repetition-experiment',
    correlationKey,
    durable: { table: 'bookings', rows },
    attempts,
    attemptsMeta
  }));
  process.exit(0);
});
