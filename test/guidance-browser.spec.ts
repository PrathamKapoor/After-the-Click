import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';

test('discover and defer an actual Cooked instruction from the workspace',async ({page})=>{
  test.skip(!existsSync((process.env.COOKED_SOURCE_DIR ?? '.local/cooked-clean')+'/src/app/api/pickup/route.ts'),'Requires local Cooked source snapshot');
  await page.goto('/');
  await page.getByRole('button',{name:'Run the demo',exact:true}).click();
  await page.getByRole('button',{name:'Source analysis'}).click();
  await page.getByLabel('Source project').selectOption('cooked');
  await page.getByRole('button',{name:'Analyse source'}).click();
  await expect(page.getByText('Pickup service unavailable. Please try again.',{exact:true})).toBeVisible();
  await page.locator('li').filter({hasText:'Pickup service unavailable. Please try again.'}).getByRole('button',{name:'Review instruction'}).click();
  const review = page.locator('#guidance-review');
  await expect(review).toContainText('src/app/api/pickup/route.ts:');
  await expect(review).toContainText('Unexpected pickup route failure (HTTP 503)');
  await expect(review).toContainText('Runtime display is unverified.');
  await expect(review.getByRole('button',{name:'Confirm interpretation'})).toBeDisabled();
  await page.getByLabel('Interpretation').fill('Check the pickup request before retrying.');
  await page.getByRole('button',{name:'Defer review'}).click();
  await expect(page.getByText('Review saved as deferred.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Continue to Cooked comparison'})).toBeHidden();
});
