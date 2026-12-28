import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const evidenceDir = process.env.BUILD07D_CAPTURE_DIR ?? 'docs/evidence/build07d/browser';
const collectionTimeout = Number(process.env.ATC_COOKED_VERIFY_TIMEOUT_MS ?? 150_000);

test('07D fresh experiment entry points, real Cooked collection and responsive evidence', async ({ page }, info) => {
  test.skip(process.env.BUILD07D_BROWSER !== '1', 'Set BUILD07D_BROWSER=1 to run fresh 07D collection and capture evidence.');
  const sourceDir = process.env.COOKED_SOURCE_DIR ?? '.local/cooked-clean';
  test.skip(!existsSync(join(sourceDir, 'src/app/api/pickup/route.ts')), 'Requires the pinned local Cooked source snapshot.');
  test.setTimeout(Math.max(300_000,collectionTimeout+90_000));
  mkdirSync(evidenceDir, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15_000);
  const capture = async (name: string) => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(evidenceDir, name + '.png'), fullPage: true, animations: 'disabled' });
  };
  const auditAccessibleNames = async () => {
    const unnamed = await page.locator('button:visible').evaluateAll(buttons => buttons
      .map(button => (button.getAttribute('aria-label') || button.textContent || '').trim())
      .filter(name => name.length === 0));
    expect(unnamed).toEqual([]);
  };
  const enterPath = async (name: string) => {
    await page.goto('/');
    await page.getByRole('button', { name, exact: true }).click();
  };

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  const paths = page.getByRole('navigation', { name: 'Experiment paths' });
  await expect(paths.getByRole('button', { name: 'Workshop registration', exact: true })).toBeVisible();
  await expect(paths.getByRole('button', { name: 'Cooked pickup', exact: true })).toBeVisible();
  await expect(paths.getByRole('button', { name: 'Incomplete evidence', exact: true })).toBeVisible();
  await expect(paths.getByRole('button', { name: 'Autonomous investigation', exact: true })).toBeVisible();
  await auditAccessibleNames();
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveAttribute('href', '#main');
  await capture('fresh-entry-desktop');

  await paths.getByRole('button', { name: 'Workshop registration', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Release comparison', exact: true })).toBeVisible();
  await expect(page.getByLabel('Workflow')).toHaveValue('workshop');
  await expect(page.getByRole('button', { name: 'Run comparison', exact: true })).toBeDisabled();
  await auditAccessibleNames();
  await page.getByText('Confirmed claim history', { exact: true }).click();
  await page.getByRole('button', { name: 'Refresh history', exact: true }).click();
  await expect(page.locator('#claim-history')).toHaveText('No confirmed claim revisions.');
  await capture('fresh-workshop-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await capture('fresh-workshop-mobile');

  await enterPath('Incomplete evidence');
  await expect(page.locator('#cooked-experiment-path')).toContainText('withhold the terminal readback');
  await expect(page.locator('#cooked-saved button')).toHaveCount(0);
  await expect(page.locator('#cooked-evidence-run option')).toHaveCount(1);
  await capture('fresh-incomplete-path');
  await enterPath('Autonomous investigation');
  await expect(page.locator('#cooked-experiment-path')).toContainText('start an investigation from HTTP observations alone');
  await expect(page.locator('#cooked-saved button')).toHaveCount(0);
  await expect(page.locator('#cooked-evidence-run option')).toHaveCount(1);
  await capture('fresh-investigation-path');

  await page.setViewportSize({ width: 1366, height: 900 });
  await enterPath('Cooked pickup');
  await expect(page.locator('#cooked-saved button')).toHaveCount(0);
  await expect(page.locator('#cooked-evidence-run option')).toHaveCount(1);
  await capture('fresh-cooked-path');
  await enterPath('Autonomous investigation');
  await expect(page.locator('#cooked-experiment-path')).toContainText('start an investigation from HTTP observations alone');
  await expect(page.locator('#cooked-saved button')).toHaveCount(0);
  await expect(page.locator('#cooked-evidence-run option')).toHaveCount(1);
  await page.getByRole('button', { name: 'Review Cooked source guidance', exact: true }).click();
  await page.locator('li').filter({ hasText: 'Pickup service unavailable. Please try again.' })
    .getByRole('button', { name: 'Review instruction', exact: true }).click();
  const editor = page.locator('#guidance-review');
  await expect(editor).toContainText('Unexpected pickup route failure (HTTP 503)');
  await page.getByRole('button', { name: 'Use sample interpretation', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm interpretation', exact: true })).toBeEnabled();
  await capture('cooked-review-ready');
  await page.getByRole('button', { name: 'Confirm interpretation', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to Cooked comparison', exact: true }).click();
  const guidance = page.getByRole('combobox', { name: 'Guidance review', exact: true });
  await expect(guidance).not.toHaveValue('');
  await page.getByLabel('Apply this reviewed scenario to the selected revisions').check();
  await page.getByRole('button', { name: 'Bind review to revisions', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run isolated comparison', exact: true })).toBeEnabled();
  await capture('cooked-bound-before-run');

  const startedAt = Date.now();
  const stages: { text: string; offsetMs: number }[] = [];
  let lastStage = '';
  const observer = setInterval(async () => {
    const status = await page.locator('#cooked-status').textContent().catch(() => null);
    if (status && lastStage !== status) {
      lastStage = status;
      stages.push({ text: status, offsetMs: Date.now() - startedAt });
    }
  }, 250);
  const launchResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
    /\/cooked\/reviews\/[^/]+\/run$/.test(response.url()), { timeout: collectionTimeout });
  const runAction = page.getByRole('button', { name: 'Run isolated comparison', exact: true }).click();
  const launch = await launchResponse;
  const launchStatus = launch.status();
  const launchBody = await launch.json();
  await runAction;
  let completedRun: { status?: string; elapsedMs?: number } | undefined;
  await expect.poll(async () => {
    const current = await page.request.get(new URL('/cooked/runs/' + launchBody.id, page.url()).toString());
    expect(current.status()).toBe(200);
    const payload: { status?: string; elapsedMs?: number } = await current.json();
    completedRun = payload;
    return payload.status;
  }, { timeout: collectionTimeout, intervals: [750,1500,2000] }).toBe('complete');
  if (!completedRun) throw new Error('Cooked collection completed without a readable run record.');
  clearInterval(observer);
  expect(launchStatus).toBe(202);
  expect(launchBody.id).toMatch(/^[a-f0-9-]+$/);
  await expect(page.locator('#cooked-result h2')).toHaveText('Regression', { timeout: 150_000 });
  const startToHeadingMs = Date.now() - startedAt;
  await expect(page.locator('#cooked-status')).toContainText('Fresh comparison complete in', { timeout: 150_000 });
  await expect(page.getByRole('heading', { name: 'Collected terminal records', exact: true })).toBeVisible();
  await expect(page.locator('#cooked-saved button')).toHaveCount(1);
  await auditAccessibleNames();
  expect(stages.some(stage => stage.text.includes('Checking source and installed dependencies'))).toBe(true);
  expect(stages.some(stage => stage.text.includes('Executing the reference application'))).toBe(true);
  expect(stages.some(stage => stage.text.includes('Executing the seeded candidate'))).toBe(true);
  await capture('cooked-regression-desktop');

  const investigation = page.locator('#cooked-investigation');
  const investigationOutput = page.locator('#cooked-investigation-output');
  await expect(investigation).toHaveAttribute('open', '');
  await expect(investigation.getByLabel('Starting evidence')).toHaveValue('http-only');
  await investigation.getByRole('button', { name: 'Start investigation', exact: true }).click();
  await expect(investigationOutput.getByRole('heading')).toHaveText('Regression', { timeout: 30_000 });
  await expect(investigationOutput).toContainText('Actual cost 5 of 10', { timeout: 30_000 });
  await expect(investigationOutput.locator('.kind-observation').first()).toBeVisible();
  await capture('cooked-investigation-regression');

  await page.getByRole('button', { name: 'Re-evaluate without readback', exact: true }).click();
  await expect(page.locator('#cooked-result h2')).toHaveText('Unresolved comparison');
  await expect(page.locator('#cooked-result')).not.toContainText('After: tickets / held');
  await expect(page.getByRole('heading', { name: 'Collected terminal records', exact: true })).toBeVisible();
  await expect(page.locator('#cooked-result').getByText('No terminal readback was supplied. Outcomes that require durable records remain unresolved.', { exact: true })).toBeVisible();
  await capture('cooked-readback-withheld-desktop');
  await page.getByRole('button', { name: 'Re-evaluate with collected evidence', exact: true }).click();
  await expect(page.locator('#cooked-result h2')).toHaveText('Regression');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await capture('cooked-regression-mobile');

  const timing = { launchStatus, runId: launchBody.id, startToHeadingMs,
    serverElapsedMs: completedRun.elapsedMs ?? null, stages };
  writeFileSync(join(evidenceDir, 'fresh-session-timing.json'), JSON.stringify(timing, null, 2) + '\n');
  writeFileSync(join(evidenceDir, 'browser-errors.json'), JSON.stringify(errors, null, 2) + '\n');
  expect(errors).toEqual([]);
  await info.attach('fresh-session-timing', { body: JSON.stringify(timing, null, 2), contentType: 'application/json' });
});
