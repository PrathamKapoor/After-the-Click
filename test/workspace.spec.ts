import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';

const comparisonCompletionTimeout = 20_000;

async function showAccounts(page: Page) {
  await page.locator('#workspace-link').click();
  await expect(page.locator('#account')).toBeVisible();
}
for (const [width, height] of [[390,844], [768,1024], [1366,768], [1440,900], [1920,1080]]) {
  test('real release comparison at ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => errors.push(request.url()));
    await page.goto('/');
    await showAccounts(page);
    await page.locator('#enter').click();
    await expect(page.getByRole('button', { name: 'Run comparison' })).toBeDisabled();
    const register = page.getByRole('button', { name: 'Register', exact: true });
    await register.focus();
    await register.press('Enter');
    await expect(page.getByText('Request timed out | Try Again', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Try Again', exact: true }).click();
    await expect(page.locator('#portal-status')).toHaveText('Request processed');
    await page.getByRole('button', { name: 'Confirm interpretation' }).click();
    await page.getByRole('button', { name: 'Run comparison' }).click();
    await expect(page.getByRole('heading', { name: 'Regression' })).toBeVisible({ timeout: comparisonCompletionTimeout });
    await expect(page.getByRole('region',{name:'Obligation changes'})).toContainText('booking: Unchanged supported');
    await expect(page.getByRole('region',{name:'Obligation changes'})).toContainText('job: Newly contradicted');
    await expect(page.locator('mark')).toHaveText('at most one confirmation job');
    await expect(page.getByRole('row', { name: 'Confirmation jobs 1 2' })).toBeVisible();
    if (width===390) await page.getByRole('button',{name:'Replay',exact:true}).click();
    await page.getByRole('button',{name:'Restart',exact:true}).click();
    await page.getByRole('button', { name: 'Next step' }).click();
    await expect(page.getByText('Request accepted', { exact: false }).first()).toBeVisible();
    if (width===390) {
      await page.getByRole('button',{name:/Candidate .*Request accepted/}).click();
      await page.getByRole('dialog').getByRole('button',{name:'Source',exact:true}).click();
    } else await page.getByRole('button',{name:'HTTP endpoint',exact:true}).click();
    await expect(page.locator('#excerpt')).toContainText('src/server.ts:');
    await expect(page.locator('#excerpt')).toContainText("method === 'POST' && path.startsWith('/register/')");
    await expect(page.locator('#excerpt')).toContainText('INFERRED');
    await page.keyboard.press('Escape');
    const jump = page.getByRole('button',{name:'Jump to divergence'});
    await jump.click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.locator('#inspector-title')).toContainText('Two jobs queued');
    await drawer.evaluate(dialog => {
      dialog.addEventListener('close', () => dialog.setAttribute('data-close-observed', 'true'), { once: true });
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('#inspector')).toHaveAttribute('data-close-observed', 'true');
    await expect(jump).toBeFocused();
    const timeline = page.getByRole('slider',{name:'Execution step'});
    await timeline.focus();
    await expect(timeline).toBeFocused();
    await page.keyboard.press('Home');
    await expect(timeline).toHaveValue('1');
    if (width !== 390) {
      await page.getByText('View controls',{exact:true}).click();
      await page.getByRole('button',{name:'Zoom in',exact:true}).click();
      if (await page.getByRole('button',{name:'Pan right',exact:true}).isEnabled()) {
        await page.getByRole('button',{name:'Pan right',exact:true}).click();
      }
      await page.getByRole('button',{name:'Fit to view',exact:true}).click();
    } else {
      await expect(page.getByText('View controls',{exact:true})).toBeHidden();
    }
    if (width===390) await page.getByRole('button',{name:'Evidence',exact:true}).click();
    await page.getByText('Linked records', { exact: true }).click();
    await expect(page.getByText('Booking · attempt 1').first()).toBeVisible();
    await page.screenshot({ path: info.outputPath('comparison.png'), fullPage: true });
    if (width === 1440) {
      await page.getByText('Replacement review',{exact:true}).click();
      await page.getByRole('button',{name:'Approve wording'}).click();
      await expect(page.getByText(/Approved by engineer/)).toBeVisible();
      await page.screenshot({path: info.outputPath('review.png'),fullPage:true});
    }
    await page.getByRole('button', { name: 'Clean rerun' }).click();
    await expect(page.getByText('Fresh storage used for rerun')).toBeVisible({ timeout: comparisonCompletionTimeout });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(errors).toEqual([]);
  });
}
test('student timeout and support lookup stay scoped across sessions', async ({ page }, info) => {
  await page.goto('/');
  await showAccounts(page);
  await page.getByLabel('Demo account').selectOption('student');
  await page.locator('#enter').click();
  await page.getByRole('button',{name:'Simulate a registration timeout'}).click();
  await expect(page.getByText(/Please wait before trying again/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Confirmation jobs');
  await page.screenshot({path:info.outputPath('student.png'),fullPage:true});
  await page.getByRole('button',{name:'Switch account'}).click();
  await page.getByLabel('Demo account').selectOption('reviewer');
  await page.locator('#enter').click();
  await page.getByRole('button',{name:'Individual cases'}).click();
  await page.getByRole('button',{name:'Registration 1',exact:true}).click();
  await expect(page.getByText(/Total cost 4/)).toBeVisible();
  await page.getByRole('button',{name:'Investigate',exact:true}).click();
  await expect(page.locator('#investigation-status')).toContainText('Stopped · Resolved');
  await expect(page.locator('#investigation-status')).toContainText('Actual cost 3');
  const checkGate = Promise.withResolvers<void>();
  const checkStarted = Promise.withResolvers<void>();
  await page.route('**/checks', async route => {
    checkStarted.resolve();
    await checkGate.promise;
    await route.continue();
  }, { times: 1 });
  await page.getByRole('button',{name:/Check pending/}).click();
  await checkStarted.promise;
  await expect(page.getByText('Possibilities: Still running')).toBeVisible();
  await page.getByLabel('Question').selectOption('eventualJobs');
  const staleRefresh = page.waitForRequest(request => new URL(request.url()).searchParams.get('question') === 'status',
    { timeout: 1_000 }).then(() => true, () => false);
  const checkResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/checks');
  checkGate.resolve();
  expect((await checkResponse).ok()).toBe(true);
  expect(await staleRefresh).toBe(false);
  await expect(page.getByText('Inherent ambiguity')).toBeVisible();
  await expect(page.getByText('Possibilities: 1, 2')).toBeVisible();
  await page.screenshot({path:info.outputPath('support.png'),fullPage:true});
});
test('guided controls and account storage boundaries', async ({ browser, baseURL }) => {
  const engineer = await browser.newContext({ baseURL, reducedMotion:'reduce' });
  const student = await browser.newContext({ baseURL });
  try {
    const page = await engineer.newPage();
    const limited = await student.newPage();
    await page.goto('/');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link',{name:'Skip to workspace'})).toBeFocused();
    await showAccounts(page);
    await page.locator('#enter').click();
    await page.getByRole('button',{name:'Guided demo'}).click();
    await page.getByRole('button',{name:'Pause guide'}).click();
    await expect(page.getByText(/Guide paused/)).toBeVisible();
    await page.getByRole('button',{name:'Resume guide'}).click();
    await page.getByRole('button',{name:'Skip step'}).click();
    await expect(page.getByText(/Step 2 of 6/)).toBeVisible();
    await page.getByRole('button',{name:'Restart guide'}).click();
    await expect(page.getByText(/Step 1 of 6/)).toBeVisible();
    await page.getByRole('button',{name:'Exit guided demo'}).click();
    const claimsResponse = await page.request.post('/claims/confirm',{data:{workflow:'workshop',effects:['booking','job'],schedules:['saved']}});
    expect(claimsResponse.status()).toBe(201);
    const claim = await claimsResponse.json();
    const comparisonResponse = await page.request.post('/comparisons',{data:{baseline:'A',candidate:'B',claim:claim.id,key:'private-browser-marker-key-'+randomUUID(),schedules:['saved'],repeats:1}});
    expect(comparisonResponse.status()).toBe(201);
    const { id } = await comparisonResponse.json();
    await expect.poll(async ()=>(await (await page.request.get('/comparisons/'+id)).json()).status,
      { timeout: comparisonCompletionTimeout }).toBe('complete');
    const result = await (await page.request.get('/comparisons/'+id)).json();
    const marker = 'private-browser-marker-review';
    const review = await page.request.post('/comparisons/'+id+'/reviews',{data:{text:marker,evidence:result.reviewEvidence}});
    expect(review.status()).toBe(201);
    const allowed = await page.request.get('/comparisons/'+id+'/reviews');
    expect(await allowed.text()).toContain(marker);
    const exported = await page.request.get('/comparisons/'+id+'/export');
    expect(await exported.text()).not.toContain(marker);
    await limited.goto('/');
    await showAccounts(limited);
    await limited.getByLabel('Demo account').selectOption('student');
    await limited.locator('#enter').click();
    await limited.getByRole('button',{name:'Simulate a registration timeout'}).click();
    await expect(limited.getByText(/Please wait before trying again/)).toBeVisible();
    for (const suffix of ['', '/reviews', '/export', '/source']) {
      const restricted = await limited.request.get('/comparisons/'+id+suffix);
      expect(restricted.status()).toBe(404);
      expect(restricted.headers()['cache-control']).toBe('no-store');
      expect(await restricted.text()).not.toContain(marker);
    }
    expect(await limited.content()).not.toContain(marker);
    expect(await limited.evaluate(async () => ({
      local: Object.keys(localStorage), session: Object.keys(sessionStorage), databases: await indexedDB.databases(),
      caches: await caches.keys()
    }))).toEqual({local:[],session:[],databases:[],caches:[]});
    await page.getByRole('button',{name:'Switch account'}).click();
    await page.getByLabel('Demo account').selectOption('student-2');
    await page.locator('#enter').click();
    await expect(page.getByText('No registration cases are available.')).toBeVisible();
    expect(await page.content()).not.toContain(marker);
  } finally {
    await engineer.close();
    await student.close();
  }
});
