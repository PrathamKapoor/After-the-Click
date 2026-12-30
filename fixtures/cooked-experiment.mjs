#!/usr/bin/env node
// Build 29 · authorized experiment driver for the bound Cooked application
// (corrected attribution contract).
//
// Executed BY THE RUNNER as a manifest step for the approved Cooked binding.
// The driver imports the bound application's own pickup library (path passed
// via --app-lib) to compute a valid slot exactly as the application would,
// performs the real pickup booking interaction twice under ONE device
// identity, captures durable state BEFORE and AFTER the experiment, and
// attributes records to the investigated identity — never to global row
// counts. It contains no evaluation logic.
//
// Parameters: --base-url, --data-dir, --app-lib, --isolated (fresh store:
// delete the app's SQLite file before starting is done by the binding's
// startup, not here), --state-key (default pickup:v1).
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { computeOwner, extractOrders, attributeRecords, buildEvidence } from './attribution-filter.ts';

function argvValue(name) {
  const index = process.argv.indexOf('--' + name);
  return index > -1 ? process.argv[index + 1] : undefined;
}
const baseUrl = argvValue('base-url');
const dataDir = argvValue('data-dir');
const appLib = argvValue('app-lib');
const stateKey = argvValue('state-key') ?? 'pickup:v1';
const approvedDevice = argvValue('correlation-key');
if (approvedDevice && !/^[a-f0-9-]{36}$/.test(approvedDevice)) throw new Error('Invalid approved correlation device UUID');

const { pathToFileURL } = await import('node:url');
const lib = await import(pathToFileURL(appLib).href);
const { times } = lib;
const dish = lib.catalogue.find(entry => entry.id === 'momos-six') ?? lib.catalogue[0];
if (!dish) { console.log(JSON.stringify({ error: 'catalogue empty' })); process.exit(3); }
const line = { item: dish.id, prep: dish.choices[0], option: dish.options.length ? dish.options[0] : '', note: '', count: 1 };

// Preflight: establish the device session and read the application snapshot.
let pre = null;
for (let attempt = 0; attempt < 10; attempt++) {
  try {
    pre = await fetch(baseUrl + '/api/pickup', approvedDevice ? {headers:{cookie:'pickup-device='+approvedDevice}} : undefined);
    break;
  } catch {
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}
if (!pre) { console.log(JSON.stringify({ error: 'application endpoint never became reachable' })); process.exit(3); }
const setCookies = pre.headers.getSetCookie();
const cookie = approvedDevice ? 'pickup-device='+approvedDevice : setCookies.map(c => c.split(';')[0]).join('; ');
const deviceMatch = approvedDevice ?? (setCookies.join(';').match(/pickup-device=([a-f0-9-]{36})/) ?? [])[1];
if (!deviceMatch) { console.log(JSON.stringify({ error: 'no device cookie established', snapshotStatus: pre.status })); process.exit(3); }
const owner = computeOwner(deviceMatch);
const snapshot = await pre.json();

// PRE-experiment durable state (before any interaction by this identity).
const dbPath = join(dataDir, 'store.sqlite');
let preState = [];
{
  const db = new DatabaseSync(dbPath, { readOnly: true });
  preState = extractOrders(db.prepare('select key, payload from state').all(), stateKey);
  db.close();
}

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
  attemptsMeta.push({ attempt: attempts.length, status: response.status, label, ordersVisibleToCaller: orders.length, error: parsed?.error ?? null });
}

// POST-experiment durable state.
let postState = [];
{
  const db = new DatabaseSync(dbPath, { readOnly: true });
  postState = extractOrders(db.prepare('select key, payload from state').all(), stateKey);
  db.close();
}

// Attribute records to the investigated identity.
const attribution = attributeRecords(preState, postState, owner);
const evidence = buildEvidence(attribution, attempts, attemptsMeta);
for (const record of evidence) record.effectId = argvValue('effect-id') ?? undefined;

process.stdout.write(JSON.stringify({
  scenario: 'application-binding-experiment',
  correlationKey: 'pickup-device:' + deviceMatch,
  ownerPrefix: owner.slice(0, 16),
  attribution,
  // Evaluated evidence (identity-scoped delta only).
  evidence,
  // Raw global observations preserved for audit, never evaluated directly.
  rawDurable: { table: stateKey, rows: postState }
}));
process.exit(0);
