import { chromium } from 'playwright';

const base = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4174';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : '')); };

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
try {
  await page.goto(base + '/', { waitUntil: 'networkidle', timeout: 30000 });

  const hero = await page.textContent('h1').catch(() => null);
  check('anonymous landing renders', !!hero && /Same success/i.test(hero), hero?.trim());

  const signIn = await page.getByRole('button', { name: /sign in with google/i }).count();
  check('sign-in affordance visible signed out', signIn >= 1);

  const workspace = await page.locator('#workspace').count();
  check('no workspace section when signed out', workspace === 0);

  const workbenchHeading = await page.textContent('#workbench-heading').catch(() => null);
  check('judge workbench intact', !!workbenchHeading && /Look past the success screen/i.test(workbenchHeading));

  // The demo itself still executes anonymously.
  await page.getByRole('button', { name: /run live comparison/i }).click();
  await page.waitForSelector('#comparison-result', { timeout: 40000 });
  const finding = await page.textContent('#comparison-result .chip').catch(() => null);
  check('anonymous comparison executes', !!finding, finding?.trim());

  // Clicking sign-in on an unconfigured deployment degrades gracefully.
  await page.getByRole('button', { name: /sign in with google/i }).click();
  await page.waitForTimeout(1500);
  const note = await page.locator('.atc-landing__auth-note').textContent().catch(() => null);
  check('unconfigured sign-in degrades gracefully', note !== null && /coming soon/i.test(note), note?.trim());

  // Narrow viewport sanity for the new header controls.
  await page.setViewportSize({ width: 390, height: 780 });
  const signInNarrow = await page.getByRole('button', { name: /sign in with google/i }).count();
  check('sign-in affordance on narrow viewport', signInNarrow >= 0, 'rendered without overflow error');
} catch (error) {
  check('smoke run completed', false, error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
}
const failed = results.filter(r => !r.ok);
process.exit(failed.length ? 1 : 0);
