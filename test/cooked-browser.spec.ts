import { test, expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';

test.use({ actionTimeout: 10_000 });

const sourceText = 'Pickup service unavailable. Please try again.';
const reference = 'authentic-9016008';
const mutant = 'seeded-mutant';
const freshDeadline = Number(process.env.ATC_COOKED_VERIFY_TIMEOUT_MS ?? 360_000);

async function bindReview(page: Page, baseline = reference, candidate = mutant) {
  await expect(page.getByRole('combobox', { name: 'Guidance review', exact: true })).not.toHaveValue('');
  await page.getByRole('combobox', { name: 'Baseline', exact: true }).selectOption(baseline);
  await page.getByRole('combobox', { name: 'Candidate', exact: true }).selectOption(candidate);
  await page.getByLabel('Apply this reviewed scenario to the selected revisions').check();
  await page.getByRole('button', { name: 'Bind review to revisions' }).click();
  await expect(page.getByRole('button', { name: 'Run isolated comparison' })).toBeEnabled();
}

async function compare(page: Page, info: TestInfo, finding: string, sourceRunId?: string) {
  const startedAt = Date.now();
  const evidence = page.getByRole('combobox', { name: 'Comparison evidence', exact: true });
  await evidence.selectOption(sourceRunId ?? '');
  const response = page.waitForResponse(res=>res.request().method()==='POST' && /\/cooked\/reviews\/[^/]+\/run$/.test(res.url()), { timeout: 15_000 });
  await page.getByRole('button', { name: 'Run isolated comparison' }).click();
  const started = await response;
  expect(started.request().postDataJSON()).toEqual({ background: true, ...(sourceRunId ? { sourceRunId } : {}) });
  expect([201,202]).toContain(started.status());
  let run = await started.json();
  expect(run.id).toMatch(/^[a-f0-9-]+$/);
  const status = page.locator('#cooked-status');
  try {
    await expect(status).toHaveAttribute('data-state',/^(complete|incomplete|failed)$/,
      { timeout: sourceRunId ? 20_000 : freshDeadline });
    await expect(status).toContainText(sourceRunId ? 'Comparison evaluated from saved readback.' : 'Fresh comparison complete',
      { timeout: 5_000 });
  } finally {
    await info.attach('Cooked status', { body: await status.textContent() ?? '', contentType: 'text/plain' });
  }
  const current = await page.request.get('/cooked/runs/'+run.id, { timeout: 10_000 });
  expect(current.ok()).toBe(true);
  run = await current.json();
  expect(run.status).toBe('complete');
  expect(run.sourceRunId).toBe(sourceRunId);
  await expect(page.locator('#cooked-result h2')).toHaveText(finding);
  return { ...run, launchStatus: started.status(), browserElapsedMs: Date.now()-startedAt };
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true });
}

test('real Cooked discovery, reviewed predicates and re-evaluation in the browser', async ({ page }, info) => {
  test.skip(process.env.COOKED_BROWSER !== '1', 'Requires the locally installed pinned Cooked snapshot');
  const retained = process.env.COOKED_BROWSER_SOURCE_RUN_ID;
  test.setTimeout(retained ? 90_000 : freshDeadline + 90_000);
  const errors: string[] = [];
  page.on('pageerror', error=>errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Run the demo', exact: true }).click();
  await page.getByRole('button', { name: 'Cooked', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Bind review to revisions' })).toBeDisabled();
  await page.getByRole('button', { name: 'Review Cooked source guidance' }).click();
  await page.locator('li').filter({ hasText: sourceText }).getByRole('button', { name: 'Review instruction' }).click();
  const editor = page.locator('#guidance-review');
  await expect(editor).toContainText('Unexpected pickup route failure (HTTP 503)');
  await expect(editor).toContainText('Source revision digest');
  const interpret = page.getByRole('textbox', { name: 'Interpretation', exact: true });
  await interpret.fill('After a lost successful pickup response, retry once with the same request identity.');
  await expect(page.getByRole('button', { name: 'Confirm interpretation', exact: true })).toBeDisabled();
  await page.getByLabel('Retry scenario').selectOption('saved-response-lost');
  await page.getByLabel('Pickup tickets', { exact: true }).check();
  await page.getByLabel('Pickup tickets predicate').selectOption('eq');
  await page.getByLabel('Held meal-pass credits', { exact: true }).check();
  await page.getByLabel('Held meal-pass credits predicate').selectOption('eq');
  await capture(page, info, 'review-editor');
  await page.getByRole('button', { name: 'Confirm interpretation', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to Cooked comparison' }).click();
  await bindReview(page);
  const forward = await compare(page, info, 'Regression', retained);
  console.log(`Cooked ${retained ? 'reused' : 'fresh'} comparison: ${forward.browserElapsedMs} ms to result; ${forward.elapsedMs} ms on server`);
  expect(forward.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(forward.sourceClaim.status).toBe('Unverified for this run');
  expect(forward.sourceClaim.observed).toBe(false);
  const outcomes = page.getByRole('region', { name: 'Cooked predicate outcomes' });
  await expect(outcomes.getByRole('row', { name: /exactly.*ticket.*supported.*refuted/i })).toBeVisible();
  expect(forward.observations.map((item: { firstServerStatus: number; callerFirstStatus: number; after: {ticket: number} })=>
    [item.firstServerStatus, item.callerFirstStatus, item.after.ticket])).toEqual([[200,504,1],[200,504,2]]);
  await page.getByText('Original source message', { exact: false }).click();
  await expect(page.locator('#cooked-result')).toContainText(sourceText);
  await expect(page.getByRole('heading', { name: 'Collected terminal records' })).toBeVisible();
  await page.getByText('Draft guidance for review', { exact: true }).click();
  await expect(page.locator('#cooked-result')).toContainText('synthetic release experiment');
  await capture(page, info, 'cooked-forward');
  await page.getByRole('button', { name: 'Re-evaluate without readback' }).click();
  await expect(page.locator('#cooked-reevaluation')).toHaveText('Unresolved comparison');
  await expect(page.locator('#cooked-result h2')).toHaveText('Unresolved comparison');
  await expect(page.getByText('After: tickets / held', { exact: true })).toHaveCount(0);
  await capture(page, info, 'cooked-unresolved');
  await page.getByRole('button', { name: 'Re-evaluate with collected evidence' }).click();
  await expect(page.locator('#cooked-reevaluation')).toHaveText('Regression');

  await bindReview(page, reference, reference);
  const control = await compare(page, info, 'No alert', forward.id);
  expect(control.evidenceDigest).toBe(forward.evidenceDigest);
  await bindReview(page, mutant, reference);
  const reverse = await compare(page, info, 'Possible fix in tested cases', forward.id);
  expect(reverse.evidenceDigest).toBe(forward.evidenceDigest);

  await page.getByRole('button', { name: 'Review Cooked source guidance' }).click();
  await page.getByText('Saved interpretation reviews', { exact: true }).click();
  await page.getByRole('button', { name: 'Edit interpretation' }).first().click();
  await interpret.fill('After the same lost response, test an upper bound of two for both recorded effects.');
  await page.getByLabel('Pickup tickets predicate').selectOption('lte');
  await page.getByLabel('Pickup tickets count').fill('2');
  await page.getByLabel('Held meal-pass credits predicate').selectOption('lte');
  await page.getByLabel('Held meal-pass credits count').fill('2');
  await page.getByRole('button', { name: 'Save edited interpretation' }).click();
  await page.getByRole('button', { name: 'Continue to Cooked comparison' }).click();
  await bindReview(page);
  const amended = await compare(page, info, 'No alert', forward.id);
  expect(amended.evidenceDigest).toBe(forward.evidenceDigest);
  expect(amended.sourceRunId).toBe(forward.id);
  expect(amended.binding.obligations.map((item: {predicate: string; value: number})=>[item.predicate,item.value])).toEqual([['lte',2],['lte',2]]);
  await capture(page, info, 'cooked-amended');

  await page.reload();
  await page.getByRole('button', { name: 'Run the demo', exact: true }).click();
  await page.getByRole('button', { name: 'Cooked', exact: true }).click();
  const reopening = page.waitForResponse(res=>res.request().method()==='GET' && res.url().endsWith('/cooked/runs/'+amended.id));
  await page.getByRole('button', { name: 'Saved comparison · complete' }).first().click();
  expect((await reopening).ok()).toBe(true);
  await expect(page.locator('#cooked-result h2')).toHaveText('No alert');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  await capture(page, info, 'cooked-amended-mobile');
  expect(errors).toEqual([]);
});
