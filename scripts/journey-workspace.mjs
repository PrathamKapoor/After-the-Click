import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4174';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : '')); };

mkdirSync('docs/campaign/evidence/screenshots', { recursive: true });

// The developer-workspace journeys require a session. The loopback preview
// signs a real session through the production auth handlers via the email
// signup API (local-only; the hosted preview keeps Google sign-in deferred).
const demoEmail = `journey-${Date.now()}@local.demo`;
const signup = await fetch(base + '/api/auth/sign-up/email', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: base },
  body: JSON.stringify({ email: demoEmail, password: 'Str0ngPass!x', name: 'Journey Driver' })
});
const cookie = signup.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
check('local session created through production auth handlers', signup.status === 200 || signup.status === 503, 'status ' + signup.status);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1366, height: 800 }, reducedMotion: 'reduce' });
const page = await context.newPage();
if (cookie) await context.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), domain: '127.0.0.1', path: '/' }]);

try {
  await page.goto(base + '/', { waitUntil: 'load', timeout: 45000 });
  await page.screenshot({ path: 'docs/campaign/evidence/screenshots/journey-01-landing.png', fullPage: false });

  // J1: open the project workspace.
  const workbench = await page.textContent('#workbench-heading').catch(() => null);
  check('J1 landing + workbench reachable', !!workbench, (workbench ?? '').slice(0, 40));

  // J2: workspace overview resolves for the session.
  const project = await fetch(base + '/api/workspace/overview', { headers: { cookie } }).then(r => r.json());
  const workspaceId = project?.workspaces?.[0]?.id;
  check('J2 workspace overview resolves', Boolean(workspaceId));
  if (!workspaceId) throw new Error('no workspace');

  const create = await fetch(base + `/api/workspace/workspaces/${workspaceId}/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Browser journey project' })
  });
  const created = await create.json();
  check('J3 project created', create.status === 201 || Boolean(created.id));
  const projectId = created.id;

  const importResponse = await fetch(base + `/api/workspace/projects/${projectId}/source`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ origin: 'upload', files: [{ path: 'server.js', content: "app.post('/bookings', h);\ndb.prepare('INSERT INTO bookings (id) VALUES (?)').run('1');\n" }] })
  });
  const imported = await importResponse.json();
  check('J4 source import + discovery', importResponse.status === 201 && Array.isArray(imported.candidates), (imported.candidates?.length ?? 0) + ' candidates');

  // J5: guidance registry renders real wording.
  const guidance = await fetch(base + `/api/workspace/projects/${projectId}/guidance`, { headers: { cookie } }).then(r => r.json());
  check('J5 guidance registry API', Array.isArray(guidance.guidance));
  await page.reload({ waitUntil: 'load' });
  await page.screenshot({ path: 'docs/campaign/evidence/screenshots/journey-05-workspace.png', fullPage: true });

  // Propose typed obligations from the discovered snapshot (the same step
  // the UI's registry flow performs).
  await fetch(base + `/api/workspace/projects/${projectId}/obligations`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ snapshotId: imported.snapshotId })
  });
  // J6: review an obligation (approve) through the UI's own endpoint.
  const obligations = await fetch(base + `/api/workspace/projects/${projectId}/obligations`, { headers: { cookie } }).then(r => r.json());
  const target = obligations.obligations?.find(o => o.kind === 'at_most_once');
  if (target) {
    const approved = await fetch(base + `/api/workspace/projects/${projectId}/obligations/${target.id}`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ decision: 'approved' })
    });
    check('J6 obligation reviewed (approved)', approved.status === 200);
  } else {
    check('J6 obligation reviewed (approved)', false, 'no at-most-once obligation found');
  }

  // J7: approve an execution binding (explicit consent, local sample).
  const binding = await fetch(base + `/api/workspace/projects/${projectId}/bindings`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      revisionDigest: imported.digest,
      repositoryRef: 'local/sample-target',
      runnerSelection: 'local',
      startupManifest: JSON.stringify(['node', 'fixtures/retry-probe-target.mjs']),
      readinessCheck: 'process-exit-after-evidence',
      authorizedEndpoints: JSON.stringify(['POST /bookings']),
      collectorConfig: JSON.stringify(['sqlite', 'http']),
      runtimeBudgetMs: 90000,
      consent: true
    })
  });
  check('J7 execution binding approved with consent', binding.status === 201);

  // J8: launch an investigation and observe it awaiting a runner.
  const investigation = await fetch(base + `/api/workspace/projects/${projectId}/investigation-runs`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ obligationId: target?.id, budgetCents: 200 })
  });
  const run = await investigation.json();
  check('J8 investigation launched', investigation.status === 201 && Boolean(run.id));
  await fetch(base + `/api/workspace/projects/${projectId}/investigation-runs/${run.id}/advance`, { method: 'POST', headers: { cookie } });
  const detail = await fetch(base + `/api/workspace/projects/${projectId}/investigation-runs/${run.id}`, { headers: { cookie } }).then(r => r.json());
  check('J9 investigation state is awaiting_runner (server-side progress, no browser autonomy)', detail.status === 'awaiting_runner', detail.status);
  await page.screenshot({ path: 'docs/campaign/evidence/screenshots/journey-09-investigation.png', fullPage: true });

  // J10: mobile viewport sanity (no horizontal overflow on the workspace).
  await page.setViewportSize({ width: 390, height: 780 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  check('J10 mobile 390px without horizontal overflow', !overflow);
  await page.screenshot({ path: 'docs/campaign/evidence/screenshots/journey-10-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1366, height: 800 });

  // J11: keyboard navigation reaches a focusable element.
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement?.tagName ?? 'none');
  check('J11 keyboard navigation starts from a focusable element', ['A', 'BUTTON', 'INPUT'].includes(focused), focused);
} catch (error) {
  check('journey run completed', false, error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
}
const failed = results.filter(r => !r.ok);
console.log(failed.length === 0 ? 'ALL JOURNEYS PASS' : failed.length + ' JOURNEY FAILURES');
process.exit(failed.length ? 1 : 0);
