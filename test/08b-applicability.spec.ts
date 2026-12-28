import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

test('08B exposes applicability, exclusions and older reporting gaps accessibly', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('#workspace-link').click();
  await page.locator('#enter').click();

  let intercepted = false;
  await page.route('**/comparisons/*', async route => {
    const response = await route.fetch();
    const result = await response.json();
    if (route.request().method() === 'GET' && result.status === 'complete' && result.baseline && !intercepted) {
      intercepted = true;
      result.baseline.clauses[0].coverage = { applicable: 1, notApplicable: 1, applicabilityUnresolved: 0, decisive: 1 };
      result.candidate.clauses[0].coverage = { applicable: 1, notApplicable: 0, applicabilityUnresolved: 1, decisive: 1 };
      result.baseline.diagnostics = [{ id: result.baseline.clauses[0].id, scenario: 'saved', repetition: 1,
        applicability: 'not-applicable', status: 'Unresolved', reason: 'Guard premise is false', excludedObservations: [] }];
      result.candidate.diagnostics = [{ id: result.candidate.clauses[0].id, scenario: 'saved', repetition: 1,
        applicability: 'applicability-unresolved', status: 'Unresolved', reason: 'Guard premise is unknown',
        excludedObservations: [{ index: 2, code: 'after-cutoff', message: 'Observation was outside the evaluation window' }] }];
      result.transitions = [...(result.transitions ?? []), { id: result.candidate.clauses[0].id ?? result.candidate.clauses[0].effect ?? 'booking', transition: 'Applicability unresolved' }];
      result.evidenceDiagnostics = [{ code: 'invalid-completeness', field: 'complete', effect: 'booking',
        message: 'A reported row had an invalid completeness flag', affectsCompleteness: true }];
    }
    await route.fulfill({ response, json: result });
  });

  await page.getByRole('button', { name: 'Confirm interpretation' }).click();
  await page.getByRole('button', { name: 'Run comparison' }).click();
  await expect(page.getByText(/Applicability unresolved/).first()).toBeVisible();
  const details = page.getByText('Applicability and diagnostic summary', { exact: true });
  await details.click();
  await expect(page.getByText('1 applicable · 1 not applicable · 0 applicability unresolved')).toBeVisible();
  await expect(page.getByText(/Not applicable · Guard premise is false/)).toBeVisible();
  await expect(page.locator('.applicability-summary')).toContainText('Applicability unresolved');
  await expect(page.getByText('after-cutoff')).toBeVisible();
  await expect(page.getByText('invalid-completeness')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const capture=process.env.BUILD08B_BROWSER_EVIDENCE;
  if (capture) {
    mkdirSync(capture,{recursive:true});
    await page.evaluate(readFileSync('docs/evidence/build06/tools/vendor/axe.min.js','utf8'));
    const audit=await page.evaluate(async ()=>{
      const axe=(globalThis as typeof globalThis & {axe:{run:(selector:string)=>Promise<{
        violations:{id:string;impact:string}[];incomplete:unknown[];passes:unknown[]
      }>}}).axe;
      const {violations,incomplete,passes}=await axe.run('.applicability-summary');
      return {violations:violations.map(({id,impact})=>({id,impact})),incomplete:incomplete.length,passes:passes.length};
    });
    expect(audit.violations).toEqual([]);
    writeFileSync(join(capture,'expanded-diagnostics-axe.json'),JSON.stringify(audit,null,2)+'\n');
    await page.locator('.applicability-summary').screenshot({path:join(capture,'expanded-diagnostics-mobile.png')});
  }
});

test('08B labels persisted comparisons without applicability metadata as unknown', async ({ page }) => {
  await page.goto('/');
  await page.locator('#workspace-link').click();
  await page.locator('#enter').click();
  await page.route('**/comparisons/*', async route => {
    const response = await route.fetch();
    const result = await response.json();
    if (route.request().method() === 'GET' && result.status === 'complete' && result.baseline) {
      for (const side of [result.baseline,result.candidate]) {
        delete side.applicability;
        delete side.diagnostics;
        for (const clause of side.clauses ?? []) delete clause.coverage;
      }
      delete result.evidenceDiagnostics;
      result.transitions = (result.transitions ?? []).filter((item: { transition?: unknown })=>!String(item.transition).toLowerCase().includes('applicab'));
    }
    await route.fulfill({ response, json: result });
  });
  await page.getByRole('button', { name: 'Confirm interpretation' }).click();
  await page.getByRole('button', { name: 'Run comparison' }).click();
  await page.getByText('Applicability and diagnostic summary', { exact: true }).click();
  await expect(page.getByText(/Applicability reporting metadata unknown/).first()).toBeVisible();
  await expect(page.getByText('Per case reporting metadata unknown for this saved comparison.')).toBeVisible();
});
