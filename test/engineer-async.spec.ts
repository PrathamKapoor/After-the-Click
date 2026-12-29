import { expect, test } from '@playwright/test';

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('engineer portal ignores registration results after the workflow changes', async ({ page }) => {
  await page.route('**/sessions', route => route.fulfill(json({ role: 'engineer', mode: 'operator' })));
  await page.route('**/workspace', route => route.fulfill(json({ manifests: [
    { workflow: 'workshop', build: 'A', action: 'Register' }, { workflow: 'workshop', build: 'B', action: 'Register' },
    { workflow: 'equipment', build: 'A', action: 'Reserve' }, { workflow: 'equipment', build: 'B', action: 'Reserve' },
  ], guides: [
    { guide: 'Workshop', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
    { guide: 'Equipment', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
  ] })));
  let portalId = 0;
  await page.route('**/portal', route => route.fulfill(json({ id: `portal-${++portalId}` })));

  const finishA = Promise.withResolvers<void>();
  const finishB = Promise.withResolvers<void>();
  let started = 0;
  const bothStarted = Promise.withResolvers<void>();
  await page.route('**/register/**', async route => {
    const index = started++;
    if (started === 2) bothStarted.resolve();
    await (index === 0 ? finishA.promise : finishB.promise);
    await route.fulfill({ ...json({ error: 'Late retry failure' }), status: 503 });
  });

  await page.goto('/');
  if (await page.locator('#opening').isVisible()) await page.locator('#workspace-link').click();
  await page.getByLabel('Demo account').selectOption('engineer');
  await page.locator('#enter').click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await bothStarted.promise;

  await page.locator('#workflow').evaluate(select => {
    (select as HTMLSelectElement).value = 'equipment';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  finishA.resolve();
  finishB.resolve();

  await expect(page.locator('#portal-status')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toBeHidden();
});

test('engineer portal ignores retry results after leaving the comparison view', async ({ page }) => {
  await page.route('**/sessions', route => route.fulfill(json({ role: 'engineer', mode: 'operator' })));
  await page.route('**/workspace', route => route.fulfill(json({ manifests: [
    { workflow: 'workshop', build: 'A', action: 'Register' }, { workflow: 'workshop', build: 'B', action: 'Register' },
    { workflow: 'equipment', build: 'A', action: 'Reserve' }, { workflow: 'equipment', build: 'B', action: 'Reserve' },
  ], guides: [
    { guide: 'Workshop', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
    { guide: 'Equipment', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
  ] })));
  let portalId = 0;
  await page.route('**/portal', route => route.fulfill(json({ id: `portal-${++portalId}` })));

  const finishA = Promise.withResolvers<void>();
  const finishB = Promise.withResolvers<void>();
  const retryStarted = Promise.withResolvers<void>();
  let calls = 0;
  await page.route('**/register/**', async route => {
    calls++;
    if (calls <= 2) return route.fulfill({ ...json({ screen: 'Request timed out | Try Again' }), status: 504 });
    if (calls === 4) retryStarted.resolve();
    await (calls === 3 ? finishA.promise : finishB.promise);
    await route.fulfill(json({ screen: 'Workshop registration completed' }));
  });

  await page.goto('/');
  if (await page.locator('#opening').isVisible()) await page.locator('#workspace-link').click();
  await page.getByLabel('Demo account').selectOption('engineer');
  await page.locator('#enter').click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Try Again', exact: true }).click();
  await retryStarted.promise;

  await page.getByRole('button', { name: 'Source analysis', exact: true }).click();
  finishA.resolve();
  finishB.resolve();

  await expect(page.getByRole('heading', { name: 'Source analysis' })).toBeVisible();
  await expect(page.locator('#error')).toHaveText('');
  await page.getByRole('button', { name: 'Release comparison', exact: true }).click();
  await expect(page.locator('#portal-status')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toBeHidden();
});

test('engineer portal scope stays stale after selection changes away and back', async ({ page }) => {
  await page.route('**/sessions', route => route.fulfill(json({ role: 'engineer', mode: 'operator' })));
  await page.route('**/workspace', route => route.fulfill(json({ manifests: [
    { workflow: 'workshop', build: 'A', action: 'Register' }, { workflow: 'workshop', build: 'B', action: 'Register' },
    { workflow: 'workshop', build: 'C', action: 'Register' }, { workflow: 'equipment', build: 'A', action: 'Reserve' },
    { workflow: 'equipment', build: 'B', action: 'Reserve' },
  ], guides: [
    { guide: 'Workshop', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
    { guide: 'Equipment', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
  ] })));

  const firstA = Promise.withResolvers<void>();
  const firstB = Promise.withResolvers<void>();
  const firstPairStarted = Promise.withResolvers<void>();
  const secondA = Promise.withResolvers<void>();
  const secondB = Promise.withResolvers<void>();
  const secondPairStarted = Promise.withResolvers<void>();
  let calls = 0;
  await page.route('**/portal', async route => {
    calls++;
    if (calls === 2) firstPairStarted.resolve();
    if (calls === 4) secondPairStarted.resolve();
    await (calls === 1 ? firstA.promise : calls === 2 ? firstB.promise : calls === 3 ? secondA.promise : secondB.promise);
    const response = calls <= 2 ? json({ id: `portal-${calls}` }) : { ...json({ error: 'Late portal failure' }), status: 503 };
    await route.fulfill(response);
  });
  let registerCalls = 0;
  await page.route('**/register/**', async route => {
    registerCalls++;
    await route.fulfill(json({ screen: 'Request timed out | Try Again' }));
  });

  await page.goto('/');
  if (await page.locator('#opening').isVisible()) await page.locator('#workspace-link').click();
  await page.getByLabel('Demo account').selectOption('engineer');
  await page.locator('#enter').click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await firstPairStarted.promise;
  await page.locator('#candidate').selectOption('C');
  await page.locator('#candidate').selectOption('B');
  firstA.resolve();
  firstB.resolve();
  await expect(page.locator('#portal-status')).toHaveText('Release selection changed. Start a new portal request.');
  await expect(page.getByRole('button', { name: 'Register', exact: true })).toBeEnabled();
  expect(registerCalls).toBe(0);
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toBeHidden();

  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await secondPairStarted.promise;
  await page.locator('#candidate').selectOption('C');
  secondA.resolve();
  secondB.resolve();
  await expect(page.locator('#portal-status')).toHaveText('Release selection changed. Start a new portal request.');
  await expect(page.locator('#error')).toHaveText('');
  expect(registerCalls).toBe(0);
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toBeHidden();
});

test('engineer portal ignores late register success and failure after release selection changes', async ({ page }) => {
  await page.route('**/sessions', route => route.fulfill(json({ role: 'engineer', mode: 'operator' })));
  await page.route('**/workspace', route => route.fulfill(json({ manifests: [
    { workflow: 'workshop', build: 'A', action: 'Register' }, { workflow: 'workshop', build: 'B', action: 'Register' },
    { workflow: 'workshop', build: 'C', action: 'Register' }, { workflow: 'equipment', build: 'A', action: 'Reserve' },
    { workflow: 'equipment', build: 'B', action: 'Reserve' },
  ], guides: [
    { guide: 'Workshop', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
    { guide: 'Equipment', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] },
  ] })));
  let portalId = 0;
  await page.route('**/portal', route => route.fulfill(json({ id: `portal-${++portalId}` })));

  const firstA = Promise.withResolvers<void>();
  const firstB = Promise.withResolvers<void>();
  const firstPairStarted = Promise.withResolvers<void>();
  const secondA = Promise.withResolvers<void>();
  const secondB = Promise.withResolvers<void>();
  const secondPairStarted = Promise.withResolvers<void>();
  let calls = 0;
  await page.route('**/register/**', async route => {
    calls++;
    if (calls === 2) firstPairStarted.resolve();
    if (calls === 4) secondPairStarted.resolve();
    await (calls === 1 ? firstA.promise : calls === 2 ? firstB.promise : calls === 3 ? secondA.promise : secondB.promise);
    if (calls <= 2) await route.fulfill({ ...json({ screen: 'Request timed out | Try Again' }), status: 504 });
    else await route.fulfill({ ...json({ error: 'Late registration failure' }), status: 503 });
  });

  await page.goto('/');
  if (await page.locator('#opening').isVisible()) await page.locator('#workspace-link').click();
  await page.getByLabel('Demo account').selectOption('engineer');
  await page.locator('#enter').click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await firstPairStarted.promise;
  await page.locator('#candidate').selectOption('C');
  await page.locator('#candidate').selectOption('B');
  firstA.resolve();
  firstB.resolve();
  await expect(page.locator('#portal-status')).toHaveText('Release selection changed. Start a new portal request.');
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toBeHidden();

  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await secondPairStarted.promise;
  await page.locator('#candidate').selectOption('C');
  await page.locator('#candidate').selectOption('B');
  secondA.resolve();
  secondB.resolve();
  await expect(page.locator('#portal-status')).toHaveText('Release selection changed. Start a new portal request.');
  await expect(page.locator('#error')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Try Again', exact: true })).toBeHidden();
});

test('engineer portal suppresses a late failure after switching to a student account', async ({ page }) => {
  await page.route('**/sessions', route => {
    const account = (route.request().postDataJSON() as { account: string }).account;
    return route.fulfill(json({ role: account === 'student' ? 'student' : 'engineer', mode: 'operator' }));
  });
  await page.route('**/workspace', route => route.fulfill(json({ manifests: [
    { workflow: 'workshop', build: 'A', action: 'Register' }, { workflow: 'workshop', build: 'B', action: 'Register' },
  ], guides: [{ guide: 'Workshop', revision: '1', text: 'Retry once.', constraints: 'Same key', clauses: [] }] })));
  await page.route('**/cases', route => route.fulfill(json({ cases: [] })));
  await page.route('**/logout', route => route.fulfill(json({ ok: true })));
  let portalId = 0;
  await page.route('**/portal', route => route.fulfill(json({ id: `portal-${++portalId}` })));

  const finishA = Promise.withResolvers<void>();
  const finishB = Promise.withResolvers<void>();
  const pairStarted = Promise.withResolvers<void>();
  let calls = 0;
  await page.route('**/register/**', async route => {
    calls++;
    if (calls === 2) pairStarted.resolve();
    await (calls === 1 ? finishA.promise : finishB.promise);
    await route.fulfill({ ...json({ error: 'Late registration failure' }), status: 503 });
  });

  await page.goto('/');
  if (await page.locator('#opening').isVisible()) await page.locator('#workspace-link').click();
  await page.getByLabel('Demo account').selectOption('engineer');
  await page.locator('#enter').click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await pairStarted.promise;
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  await page.getByLabel('Demo account').selectOption('student');
  await page.locator('#enter').click();
  await expect(page.getByRole('heading', { name: 'Do I have a place?' })).toBeVisible();
  finishA.resolve();
  finishB.resolve();
  await expect(page.getByRole('heading', { name: 'Do I have a place?' })).toBeVisible();
  await expect(page.locator('#error')).toHaveText('');
});
