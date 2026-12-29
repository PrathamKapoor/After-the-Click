#!/usr/bin/env node
// Build 25 · authorized experiment driver for a bound HTTP application.
//
// This driver is executed BY THE RUNNER as a manifest step. It is generic in
// mechanism — HTTP requests against the binding's authorized endpoint plus an
// independent durable readback of the application's own SQLite store — and it
// carries no evaluation logic. Parameters come from the manifest argv:
//   --base-url URL            running application origin
//   --endpoint PATH           authorized interaction endpoint
//   --data-dir DIR            application's own SQLite directory
//   --state-file NAME         SQLite file inside data-dir
//   --state-table NAME        key/value table holding application state
//   --state-key NAME          key whose payload is the durable record set
//   --correlation-key VALUE   correlation identity for the attempts
//   --body JSON               interaction payload
// Evidence: { durable: { table, rows } } and { attempts: [...] } in the
// shapes the runner's collectors already understand.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

function argvValue(name) {
  const index = process.argv.indexOf('--' + name);
  return index > -1 ? process.argv[index + 1] : undefined;
}

const baseUrl = argvValue('base-url');
const endpoint = argvValue('endpoint');
const dataDir = argvValue('data-dir');
const stateFile = argvValue('state-file') ?? 'store.sqlite';
const stateTable = argvValue('state-table') ?? 'state';
const stateKey = argvValue('state-key');
const correlationKey = argvValue('correlation-key') ?? 'probe';
const body = argvValue('body') ? JSON.parse(argvValue('body')) : {};

const attempts = [];
const attemptsMeta = [];
const cookieJar = [];
const attempt = async (label, extraHeaders = {}) => {
  const response = await fetch(baseUrl.replace(/\/$/, '') + endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...Object.fromEntries(cookieJar), ...extraHeaders },
    body: JSON.stringify(body)
  });
  for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(';');
    const [name] = pair.split('=');
    cookieJar.length = 0;
    cookieJar.push([pair]);
  }
  let parsed = null;
  try { parsed = await response.json(); } catch { parsed = null; }
  attempts.push({ attempt: attempts.length + 1, status: response.status, bookingId: parsed?.id ?? parsed?.ticketId ?? parsed?.orderId, outcomeId: parsed?.id ?? parsed?.ticketId ?? parsed?.orderId });
  attemptsMeta.push({ attempt: attempts.length, status: response.status, label, body: parsed });
};

// Attempt 1: the interaction commits (the application decides durability).
await attempt('initial');
// Attempt 2: the same interaction repeated under the same correlation
// identity — the retry the obligation is about.
await attempt('retry-same-correlation');

// Independent durable readback from the application's own SQLite store.
const db = new DatabaseSync(join(dataDir, stateFile), { readOnly: true });
const rows = [];
const table = db.prepare(`select name from sqlite_master where type = 'table'`);
for (const { name } of table.all()) {
  try {
    const all = db.prepare(`select * from ${JSON.stringify(name)}`).all();
    rows.push({ table: name, count: all.length, sample: JSON.stringify(all).slice(0, 2000) });
  } catch { /* unreadable virtual tables are skipped */ }
}
let payloadRows = [];
if (stateKey) {
  const state = db.prepare(`select payload from ${JSON.stringify(stateTable)} where key = ?`).all(stateKey);
  for (const row of state) {
    try {
      const parsed = JSON.parse(row.payload);
      if (Array.isArray(parsed)) payloadRows.push(...parsed);
      else if (parsed && typeof parsed === 'object') payloadRows.push(parsed);
    } catch { /* non-JSON payloads are recorded raw */ }
  }
} else {
  const all = db.prepare(`select payload from ${JSON.stringify(stateTable)}`).all();
  for (const row of all) {
    try {
      const parsed = JSON.parse(row.payload);
      if (Array.isArray(parsed)) payloadRows.push(...parsed);
      else if (parsed && typeof parsed === 'object') payloadRows.push(parsed);
    } catch { /* raw */ }
  }
}
db.close();

process.stdout.write(JSON.stringify({
  scenario: 'application-binding-experiment',
  correlationKey,
  durable: { table: stateTable + (stateKey ? ':' + stateKey : ''), rows: payloadRows.length > 0 ? payloadRows : rows },
  attempts,
  attemptsMeta,
  rawTables: rows
}));
process.exit(0);
