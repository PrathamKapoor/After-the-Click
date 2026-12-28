import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.ts';

for (const width of [390,1440]) {
  test('isolated judge walkthrough at '+width, async ({ browser },info) => {
    test.setTimeout(60_000);
    const directory = mkdtempSync(join(tmpdir(),'click-judge-ui-'));
    const app = createApp(directory,Date.now,undefined,{mode:'judge'});
    const url = await app.listen();
    const first = await browser.newContext({baseURL:url,viewport:{width,height:width===390?844:900}});
    const other = await browser.newContext({baseURL:url,viewport:{width,height:width===390?844:900}});
    try {
      const page=await first.newPage();
      const second=await other.newPage();
      const errors: string[] = [];
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto('/');
      await expect(page.getByRole('navigation',{name:'Experiment paths'})).toHaveCount(0);
      await page.getByRole('button',{name:'Run the demo',exact:true}).click();
      await expect(page.getByRole('button',{name:'Source analysis'})).toHaveCount(0);
      await expect(page.getByRole('button',{name:'Cooked',exact:true})).toHaveCount(0);
      await page.getByRole('button',{name:'Register',exact:true}).click();
      await expect(page.locator('#portal-status')).toHaveText('Request timed out | Try Again');
      await page.getByRole('button',{name:'Try Again',exact:true}).click();
      await expect(page.locator('#portal-status')).toHaveText('Request processed');
      await page.getByRole('button',{name:'Confirm interpretation'}).click();
      await page.getByRole('button',{name:'Run comparison',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Regression',exact:true})).toBeVisible();
      await expect(page.getByRole('row',{name:'Confirmation jobs 1 2',exact:true})).toBeVisible();
      const clause=page.getByRole('button',{name:'at most one confirmation job',exact:true});
      await clause.click();
      await expect(page.locator('[data-witness-record]')).toHaveCount(2);
      await page.getByRole('dialog').getByRole('button',{name:'Source',exact:true}).click();
      await expect(page.getByRole('dialog')).toContainText('Source unavailable');
      await page.keyboard.press('Escape');
      await expect(clause).toBeFocused();
      await expect(page.getByText('Replacement review',{exact:true})).toHaveCount(0);
      await expect(page.getByText('Validate a manifest pair',{exact:true})).toBeHidden();
      // On the narrow layout the export is inside the inactive Evidence tab.
      const exportHref=await page.getByRole('link',{name:'Export report',includeHidden:true}).getAttribute('href');
      expect(exportHref).toBeTruthy();
      await second.goto('/');
      await second.getByRole('button',{name:'Run the demo',exact:true}).click();
      expect((await second.request.get(exportHref!)).status()).toBe(404);
      expect((await second.request.post('/source-analysis',{data:{project:'bundled'}})).status()).toBe(404);
      expect((await second.request.post('/sessions',{data:{account:'reviewer'}})).status()).toBe(403);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      expect(errors).toEqual([]);
      await page.screenshot({path:info.outputPath('judge-'+width+'.png'),fullPage:true});
    } finally {
      await first.close();
      await other.close();
      await app.close();
      rmSync(directory,{recursive:true,force:true});
    }
  });
}

test('fresh judge entry points work by keyboard at six viewport sizes and browser zoom',async ({browser},info)=>{
  const directory=mkdtempSync(join(tmpdir(),'click-judge-viewports-'));
  const app=createApp(directory,Date.now,undefined,{mode:'judge'});
  const url=await app.listen();
  const context=await browser.newContext({baseURL:url,reducedMotion:'reduce',bypassCSP:true});
  try {
    const page=await context.newPage();
    for(const [width,height] of [[360,800],[390,844],[768,1024],[1366,768],[1440,900],[1920,1080]]) {
      await page.setViewportSize({width,height});
      await page.goto('/');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link',{name:'Skip to workspace'})).toBeFocused();
      const recording=page.getByRole('button',{name:'View Cooked pickup recording',exact:true});
      await expect(recording).toBeVisible();
      await recording.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading',{name:'Cooked pickup: native 503 and retry'})).toBeVisible();
      await expect(page.getByRole('button',{name:'Run the Workshop demo',exact:true})).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      if (width===360 || width===1440) await page.screenshot({path:info.outputPath(`recorded-${width}.png`),fullPage:true});
    }
    await page.addScriptTag({path:'docs/evidence/build06/tools/vendor/axe.min.js'});
    const violations=await page.evaluate(async()=>{
      const instance=(window as unknown as {axe:{run:()=>Promise<{violations:{id:string}[]}>}}).axe;
      return (await instance.run()).violations.map(row=>row.id);
    });
    expect(violations).toEqual([]);
    const client=await context.newCDPSession(page);
    await client.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});
    expect(await page.evaluate(()=>visualViewport!.scale)).toBeGreaterThanOrEqual(1.9);
    const launch=page.getByRole('button',{name:'Run the Workshop demo',exact:true});
    await launch.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button',{name:'Register',exact:true})).toBeVisible();
  } finally {
    await context.close();
    await app.close();
    rmSync(directory,{recursive:true,force:true});
  }
});
