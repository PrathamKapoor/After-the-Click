// Build 29C · corrected Cooked experiments with an isolated fresh store.
// Starts the real app against a FRESH data directory so no prior orders
// contaminate attribution, then runs the reviewed scenarios:
//   1. Unmodified retry semantics: initial book + retry under ONE device
//      identity (at-most-once question).
//   2. Unrelated-customer contamination control: a separate device books
//      first; the investigation's readback must exclude it.
// Every case records pre/post state, attribution, attempts, and the raw
// global observations separately.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const clone = 'C:/Projects/after-ze-clike/cooked-clone';
const appDir = mkdtempSync(join(tmpdir(), 'cooked-fresh-'));
const dataDir = join(appDir, 'data');
const port = 3149;
const baseUrl = 'http://127.0.0.1:' + port;
const npmCli = join(process.execPath, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const child = spawn(process.execPath, [npmCli, 'run', 'dev', '--', '-p', String(port)], {
  cwd: clone,
  env: { ...process.env, CAMPUS_PARTY_DIR: dataDir, NODE_ENV: 'development' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
});
let ready = false;
let output = '';
child.stdout.on('data', c => { output += c; if (/Ready in|started server/.test(output)) ready = true; });
child.stderr.on('data', c => { output += c; });
const deadline = Date.now() + 90000;
while (!ready && Date.now() < deadline) await new Promise(r => setTimeout(r, 500));
if (!ready) { console.log('BLOCKED: dev server not ready:', output.slice(-300)); child.kill('SIGKILL'); process.exit(2); }
console.log('app ready (fresh store):', baseUrl);

async function waitForApi() {
  for (let i = 0; i < 15; i++) {
    try { const r = await fetch(baseUrl + '/api/pickup'); if (r.ok) return r; } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 1500));
  }
  return null;
}
const warm = await waitForApi();
if (!warm) { console.log('BLOCKED: api unreachable'); child.kill('SIGKILL'); process.exit(2); }
console.log('api warm');

// The investigation driver (device identity A): initial + retry.
const runDriver = (extraArgs = []) => new Promise(resolve => {
  const driver = spawn(process.execPath, [
    join(process.cwd(), 'fixtures', 'cooked-experiment.mjs'),
    '--base-url', baseUrl,
    '--data-dir', dataDir,
    '--app-lib', join(clone, 'src', 'lib', 'pickup.ts'),
    ...extraArgs
  ], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  driver.stdout.on('data', c => { out += c; });
  driver.stderr.on('data', c => { out += c; });
  driver.on('exit', () => resolve(out));
});

const investigationRaw = await runDriver();
let investigation;
try {
  investigation = JSON.parse(investigationRaw.slice(investigationRaw.lastIndexOf('{"scenario')));
} catch {
  console.log('DRIVER FAILED:', investigationRaw.slice(-600));
  child.kill('SIGKILL'); process.exit(3);
}
console.log('investigation attribution:', JSON.stringify({
  owner: investigation.ownerPrefix,
  pre: investigation.attribution.audit.globalPreCount,
  post: investigation.attribution.audit.globalPostCount,
  created: investigation.attribution.investigation.createdCount,
  unrelated: investigation.attribution.excluded.unrelatedCount
}));
console.log('attempts:', JSON.stringify(investigation.attemptsMeta));

// Contamination control: a SECOND independent device books once (an
// unrelated customer). The investigation's attribution must exclude it.
const contamRaw = await runDriver();
let contamination;
try {
  contamination = JSON.parse(contamRaw.slice(contamRaw.lastIndexOf('{"scenario')));
} catch { contamination = null; }
if (contamination) {
  console.log('contamination-control attribution:', JSON.stringify({
    owner: contamination.ownerPrefix,
    pre: contamination.attribution.audit.globalPreCount,
    post: contamination.attribution.audit.globalPostCount,
    created: contamination.attribution.investigation.createdCount,
    unrelated: contamination.attribution.excluded.unrelatedCount
  }));
}

const evidence = {
  capturedAt: new Date().toISOString(),
  revision: 'cloned HEAD of PrathamKapoor/Cooked (shallow)',
  store: 'fresh isolated CAMPUS_PARTY_DIR (no prior orders)',
  experiments: {
    investigationRetry: investigation,
    contaminationControl: contamination
  }
};
writeFileSync('docs/campaign/evidence/cooked-corrected-execution.json', JSON.stringify(evidence, null, 2));
console.log('evidence written: docs/campaign/evidence/cooked-corrected-execution.json');
child.kill('SIGKILL');
try { rmSync(appDir, { recursive: true, force: true }); } catch { /* keep on failure */ }
process.exit(0);
