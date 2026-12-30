import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise(done => reservation.close(done));
const base = `http://127.0.0.1:${port}`;
const evidenceDir = process.env.ATC_LANDING_CAPTURE_DIR
  ? resolve(process.env.ATC_LANDING_CAPTURE_DIR)
  : mkdtempSync(join(tmpdir(), 'atc-landing-'));
mkdirSync(evidenceDir, { recursive: true });
const child = spawn(process.execPath, ['scripts/serve-judge.mjs'], {
  env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe']
});
let logs = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { logs = (logs + chunk).slice(-8000); });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error(`Judge preview exited ${child.exitCode}`);
    try {
      const response = await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(500) });
      if (response.ok) { ready = true; break; }
    } catch { /* Wait for the loopback preview to start. */ }
    await sleep(200);
  }
  assert.ok(ready, `Judge preview did not start. ${logs}`);
  browser = await chromium.launch({ headless: true, ...(process.env.ATC_CHROMIUM_PATH ? { executablePath: process.env.ATC_CHROMIUM_PATH } : {}) });

  for (const [width, height] of [[320, 800], [390, 844], [768, 1024], [1366, 768], [1440, 900]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    await page.goto(base, { waitUntil: 'networkidle' });
    const strip = page.locator('.atc-landing__proof-strip');
    await strip.waitFor({ state: 'visible' });
    const stripBox = await strip.boundingBox();
    assert.ok(stripBox && stripBox.y >= 0 && stripBox.y + stripBox.height <= height,
      `Illustrative proof strip must fit the first viewport at ${width}px`);
    const proofText = (await strip.innerText()).replace(/\s+/g, ' ');
    assert.match(proofText, /504\s*→\s*200/i);
    assert.match(proofText, /Booking records\s*A\s*1[^B]*B\s*1/i);
    assert.match(proofText, /Confirmation jobs\s*A\s*1[^B]*B\s*2/i);
    assert.equal(await page.locator('.atc-landing__subtitle').innerText(), 'The booking timed out. You tried again. Both releases say success, but did the second one queue two confirmations?');
    assert.equal(await page.getByRole('button',{name:'Run live investigation',exact:true}).isVisible(),true);
    const geometry = await page.evaluate(() => {
      const content = document.querySelector('.atc-landing__content');
      const chapter = document.querySelector('.atc-landing__chapter-inner');
      const heading = document.querySelector('.atc-landing__chapter h2');
      return {
        document: document.documentElement.scrollWidth,
        contentClient: content.clientWidth,
        contentScroll: content.scrollWidth,
        chapterClient: chapter.clientWidth,
        chapterScroll: chapter.scrollWidth,
        headingRight: heading.getBoundingClientRect().right,
        chapterRight: chapter.getBoundingClientRect().right
      };
    });
    assert.equal(geometry.document, width, `No page overflow at ${width}px`);
    assert.ok(geometry.contentScroll <= geometry.contentClient + 1, `Hero grid must shrink at ${width}px: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.chapterScroll <= geometry.chapterClient + 1, `Evidence grid must shrink at ${width}px: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.headingRight <= geometry.chapterRight + 1, `Evidence heading must fit at ${width}px`);
    await page.screenshot({ path: resolve(evidenceDir, `landing-${width}x${height}.png`), fullPage: true });
    if (width === 320) {
      await page.getByRole('button', { name: 'Open navigation' }).focus();
      await page.keyboard.press('Enter');
      const evidenceLink = page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link', { name: 'Evidence', exact: true });
      await evidenceLink.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('heading', { name: 'The screen is not the evidence.' }).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'atc-landing-chapter-heading', 'Evidence navigation moves keyboard focus to its heading');
      await page.getByRole('button', { name: 'Explore the workbench', exact: true }).focus();
      await page.keyboard.press('Enter');
      await page.getByRole('heading', { name: 'Look past the success screen.' }).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'workbench-heading', 'Demo navigation moves keyboard focus to the workbench');
    }
    await page.close();
  }

  for (const reducedMotion of ['no-preference', 'reduce']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion });
    await page.goto(base, { waitUntil: 'networkidle' });
    const canvas = page.locator('.atc-landing canvas');
    const firstFrame = await canvas.evaluate(element => element.toDataURL());
    await sleep(800);
    const secondFrame = await canvas.evaluate(element => element.toDataURL());
    assert.equal(firstFrame === secondFrame, reducedMotion === 'reduce', 'Orbit animation must respect reduced motion');
    const before = await page.locator('.atc-landing__chapter').evaluate(element => element.style.getPropertyValue('--chapter-limb-shift'));
    await page.evaluate(() => window.scrollTo({ top: 700, behavior: 'instant' }));
    await sleep(200);
    const after = await page.locator('.atc-landing__chapter').evaluate(element => element.style.getPropertyValue('--chapter-limb-shift'));
    assert.equal(before === after, reducedMotion === 'reduce', 'Scroll choreography must respect reduced motion');
    if (reducedMotion === 'reduce') {
      const axeContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion, bypassCSP: true });
      const axePage = await axeContext.newPage();
      await axePage.goto(base, { waitUntil: 'networkidle' });
      await axePage.addScriptTag({ path: resolve(process.cwd(), 'docs/evidence/build06/tools/vendor/axe.min.js') });
      const violations = await axePage.evaluate(async () => {
        const axe = window.axe;
        return (await axe.run()).violations.map(row => row.id);
      });
      await axeContext.close();
      assert.deepEqual(violations, [], `Axe violations: ${violations.join(', ')}`);
    }
    await page.close();
  }
  console.log(`PASS: landing proof, 320px layout, keyboard focus, animation preferences and Axe; PNGs saved to ${evidenceDir}`);
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  await browser?.close();
  if (child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([once(child, 'exit'), sleep(2000)]); }
}
