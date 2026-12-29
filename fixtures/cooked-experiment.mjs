#!/usr/bin/env node
// Build 25 · authorized experiment driver for the bound Cooked application.
//
// Executed BY THE RUNNER as a manifest step for the approved Cooked binding.
// The driver imports the bound application's own pickup library (path passed
// via --app-lib) to compute a valid slot exactly as the application would,
// performs the real pickup booking interaction twice under one device
// identity, and reads back the application's own SQLite store independently.
// It contains no evaluation logic — verdicts belong to atc-eval.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

function argvValue(name) {
  const index = process.argv.indexOf('--' + name);
  return index > -1 ? process.argv[index + 1] : undefined;
}
const baseUrl = argvValue('base-url');
const dataDir = argvValue('data-dir');
const appLib = argvValue('app-lib');

const { pathToFileURL } = await import('node:url');
const lib = await import(pathToFileURL(appLib).href);
const { times } = lib;
const dish = lib.catalogue.find(entry => entry.id === 'momos-six') ?? lib.catalogue[0];
if (!dish) { console.log(JSON.stringify({ error: 'catalogue empty' })); process.exit(3); }
const line = { item: dish.id, prep: dish.choices[0], option: dish.options.length ? dish.options[0] : '', note: '', count: 1 };

// Preflight: establish the device session and read the application snapshot.
// The dev server compiles the route on first request; retry briefly.
let pre = null;
for (let attempt = 0; attempt < 10; attempt++) {
  try {
    pre = await fetch(baseUrl + '/api/pickup');
    break;
  } catch (error) {
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}
if (!pre) { console.log(JSON.stringify({ error: 'application endpoint never became reachable' })); process.exit(3); }
const setCookies = pre.headers.getSetCookie();
const cookie = setCookies.map(c => c.split(';')[0]).join('; ');
const deviceMatch = (setCookies.join(';').match(/pickup-device=([a-f0-9-]{36})/) ?? [])[1];
const snapshot = await pre.json();
if (!deviceMatch) { console.log(JSON.stringify({ error: 'no device cookie established', snapshotStatus: pre.status })); process.exit(3); }

// Compute a valid slot with the application's own rules.
const options = times(snapshot.now, 0, [line], snapshot.loads ?? []);
const slot = options[0];
if (!slot) { console.log(JSON.stringify({ error: 'no available pickup slot computed', snapshotNow: snapshot.now })); process.exit(3); }

const attempts = [];
const attemptsMeta = [];
for (const label of ['initial', 'retry-same-correlation']) {
  const response = await fetch(baseUrl + '/api/pickup', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      request: deviceMatch,
      action: { kind: 'book', name: 'Investigation', canteen: 0, slot, lines: [line], benefit: '', payment: 'UPI' }
    })
  });
  let parsed = null;
  try { parsed = await response.json(); } catch { parsed = null; }
  const orders = parsed?.tickets ?? parsed?.orders ?? [];
  attempts.push({ attempt: attempts.length + 1, status: response.status, ticketId: orders[0]?.id ?? null });
  attemptsMeta.push({ attempt: attempts.length, status: response.status, label, orders: orders.length, error: parsed?.error ?? null });
  if (attempts.length === 1 && response.status === 503) {
    // Controlled response loss simulation is not injectable for this app
    // without a fault schedule; the retry still follows.
  }
}

// Independent durable readback of Cooked's own SQLite store.
const db = new DatabaseSync(join(dataDir, 'store.sqlite'), { readOnly: true });
const stateRows = db.prepare('select key, payload from state').all();
const pickupState = stateRows.find(row => row.key === 'pickup:v1');
const parsedState = pickupState ? JSON.parse(pickupState.payload) : null;
const durableOrders = parsedState?.orders ?? [];
db.close();

process.stdout.write(JSON.stringify({
  scenario: 'application-binding-experiment',
  correlationKey: 'pickup-device:' + deviceMatch,
  durable: { table: 'state:pickup:v1', rows: durableOrders },
  attempts,
  attemptsMeta
}));
process.exit(0);
