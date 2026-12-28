import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
  test(`B to C shows both changes at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByRole('button',{name:'Workshop registration',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Release comparison',exact:true})).toBeVisible();
    await page.locator('#baseline').selectOption('B');
    await page.locator('#candidate').selectOption('C');
    await page.getByRole('button', { name: 'Confirm interpretation' }).click();
    await page.getByRole('button', { name: 'Run comparison' }).click();

    await expect(page.getByRole('heading', { name: 'Regression', exact: true })).toBeVisible();
    const changes = page.getByRole('region', { name: 'Obligation changes' });
    await expect(changes).toContainText('booking: Newly contradicted');
    await expect(changes).toContainText('job: Existing contradiction');
  });
}
