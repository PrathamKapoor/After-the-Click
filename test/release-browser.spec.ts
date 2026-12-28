import { expect, test } from '@playwright/test';

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('recorded Cooked gallery is labeled as recorded and works on mobile', async ({ page }, info) => {
  await page.route('**/demo/cooked-recorded', route => route.fulfill(json({
    recorded: true,
    label: 'Build 08C verified browser capture',
    sourceRevision: '9016008fe72f8beda0ceb06d33056025e92b8fb4',
    examples: [{ id: 'native-503-prewrite', title: 'Native 503 before write', finding: 'Retry succeeds once.',
      summary: 'An authentic route returned 503 before the database write completed.', steps: [
        { label: '503', detail: 'The route returned its native failure response.' },
        { label: 'Retry', detail: 'The same request identity was submitted again.' },
        { label: 'Readback', detail: 'One ticket and one held credit were present.' },
      ] }],
  })));
  await page.goto('/');
  await expect(page).toHaveTitle('After the Click · Retry evidence');
  await expect(page.locator('.hero-key span')).toHaveText('↵');
  await page.getByRole('button', { name: 'View Cooked pickup recording', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cooked pickup: native 503 and retry' })).toBeVisible();
  await expect(page.getByText(/Recorded browser capture/)).toBeVisible();
  await expect(page.getByText(/not a live application session/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: info.outputPath('recorded-cooked-gallery-mobile.png'), fullPage: true, animations: 'disabled' });
});

test('Cooked guidance keeps the saved-response scenario and exposes native 503 prewrite review', async ({ page }) => {
  let savedReview: Record<string, unknown> | undefined;
  const candidate = { id: 'pickup-error', text: 'Pickup service unavailable. Please try again.',
    revision: 'test-revision', trigger: 'Static error call with status 503',
    source: { file: 'src/app/api/pickup/route.ts', startLine: 90, startColumn: 12, endLine: 90, endColumn: 76,
      startOffset: 100, endOffset: 164, digest: 'test-file-digest' } };
  await page.route('**/sessions', route => route.fulfill(json({ role: 'engineer', mode: 'operator' })));
  await page.route('**/workspace', route => route.fulfill(json({ manifests: [
    { workflow: 'workshop', build: 'A', action: 'Register' }, { workflow: 'workshop', build: 'B', action: 'Register' },
  ], guides: [{ guide: 'Workshop', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] }] })));
  await page.route('**/guidance-reviews**', async route => {
    if (route.request().method() === 'POST') {
      savedReview = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill(json({ id: 'native-review', scenario: 'native-503-prewrite' }));
    }
    return route.fulfill(json({ reviews: [] }));
  });
  await page.route('**/cooked/runs', route => route.fulfill(json({ runs: [] })));
  await page.route('**/source-analysis', route => route.fulfill(json({ files: [], components: [], edges: [], unresolved: [],
    entryPoints: [], effects: [], guidance: [candidate] })));
  await page.goto('/');
  await page.getByRole('button', { name: 'Cooked pickup', exact: true }).click();
  await page.getByRole('button', { name: 'Review Cooked source guidance', exact: true }).click();
  await page.getByRole('button', { name: 'Review instruction', exact: true }).click();
  const scenario = page.getByLabel('Retry scenario');
  await expect(scenario.getByRole('option', { name: /Saved response lost/ })).toBeAttached();
  await expect(scenario.getByRole('option', { name: /Native HTTP 503 before durable write/ })).toBeAttached();
  await scenario.selectOption('native-503-prewrite');
  await expect(page.getByText(/authentic route returned its native 503 before the write completed/)).toBeVisible();
  await page.getByRole('button', { name: 'Use sample interpretation', exact: true }).click();
  const interpretation = page.getByRole('textbox', { name: 'Interpretation', exact: true });
  await expect(interpretation).toHaveValue(/native HTTP 503 case before persistence/);
  await scenario.selectOption('saved-response-lost');
  await expect(interpretation).toHaveValue(/lost successful pickup response/);
  await scenario.selectOption('native-503-prewrite');
  await expect(interpretation).toHaveValue(/native HTTP 503 case before persistence/);
  const confirm = page.getByRole('button', { name: 'Confirm interpretation', exact: true });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect.poll(() => savedReview?.scenario).toBe('native-503-prewrite');
});
