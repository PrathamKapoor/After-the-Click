import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

test('probe the retained Cooked regression at 390px', async ({ page }) => {
  test.skip(process.env.BUILD07D_BROWSER !== '1', 'Use only with a prepared private 07D database.');
  const database = process.env.ATC_PLAYWRIGHT_DIR ?? '';
  test.skip(!existsSync(join(database, 'workspace.sqlite')), 'Requires a private database with a completed Cooked run.');
  const output = process.env.BUILD07D_CAPTURE_DIR ?? 'docs/evidence/build07d/browser';
  mkdirSync(output, { recursive: true });
  const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
  const axeSource = readFileSync('docs/evidence/build06/tools/vendor/axe.min.js', 'utf8');
  await page.goto('/');
  await page.evaluate(axeSource as never);
  const landingAxe = await page.evaluate(async tags => {
    const result = await (globalThis as typeof globalThis & { axe: { run: (context: Document, options: unknown) => Promise<any> } })
      .axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return { passes: result.passes.length, incomplete: result.incomplete.length, violations: result.violations.map((violation: any) => ({
      id: violation.id, impact: violation.impact, help: violation.help, nodes: violation.nodes.map((node: any) => node.target)
    })) };
  }, axeTags);
  await page.getByRole('button', { name: 'Cooked pickup', exact: true }).click();
  const saved = page.locator('#cooked-saved button').first();
  await expect(saved).toBeVisible();
  await saved.click();
  await expect(page.locator('#cooked-result h2')).toHaveText('Regression');
  const cookedAxe = await page.evaluate(async tags => {
    const result = await (globalThis as typeof globalThis & { axe: { run: (context: Document, options: unknown) => Promise<any> } })
      .axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return { passes: result.passes.length, incomplete: result.incomplete.length, violations: result.violations.map((violation: any) => ({
      id: violation.id, impact: violation.impact, help: violation.help, nodes: violation.nodes.map((node: any) => node.target)
    })) };
  }, axeTags);
  const investigation = page.locator('#cooked-investigation');
  await investigation.getByText('Investigate the release finding', { exact: true }).click();
  await expect(investigation.getByLabel('Starting evidence')).toHaveValue('http-only');
  await investigation.getByRole('button', { name: 'Start investigation', exact: true }).click();
  const investigationOutput = page.locator('#cooked-investigation-output');
  await expect(investigationOutput.getByRole('heading')).toHaveText('Regression', { timeout: 30_000 });
  await expect(investigationOutput).toContainText('Actual cost 5 of 10', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Re-evaluate without readback', exact: true }).click();
  await expect(page.locator('#cooked-result h2')).toHaveText('Unresolved comparison');
  await expect(page.locator('#cooked-result')).not.toContainText('After: tickets / held');
  await expect(page.locator('#cooked-result')).toContainText('No terminal readback was supplied. Outcomes that require durable records remain unresolved.');
  await page.getByRole('button', { name: 'Re-evaluate with collected evidence', exact: true }).click();
  await expect(page.locator('#cooked-result h2')).toHaveText('Regression');
  await page.setViewportSize({ width: 390, height: 844 });
  const audit = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const offenders = [...document.querySelectorAll<HTMLElement>('body *')].map(element => {
      const rect = element.getBoundingClientRect();
      return { tag: element.tagName.toLowerCase(), id: element.id, className: String(element.className),
        text: (element.textContent ?? '').trim().slice(0, 100), left: Math.round(rect.left), right: Math.round(rect.right),
        width: Math.round(rect.width), scrollWidth: element.scrollWidth };
    }).filter(item => item.right > width + 1 || item.left < -1 || item.width > width + 1)
      .sort((a, b) => b.right - a.right);
    return { viewportWidth: width, documentWidth: document.documentElement.scrollWidth, offenders: offenders.slice(0, 30) };
  });
  await page.screenshot({ path: join(output, 'cooked-regression-mobile-probe.png'), fullPage: true, animations: 'disabled' });
  writeFileSync(join(output, 'responsive-probe.json'), JSON.stringify(audit, null, 2) + '\n');
  writeFileSync(join(output, 'axe-fresh-states.json'), JSON.stringify({ tags: axeTags, landing: landingAxe, cooked: cookedAxe }, null, 2) + '\n');
  expect(audit.documentWidth).toBe(audit.viewportWidth);
});
