import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test.use({contextOptions:{reducedMotion:'no-preference'}});
const destination = process.env.BUILD03_CAPTURE_DIR ?? 'docs/evidence/build03/after';
for (const [width,height] of [[360,800],[390,844],[768,1024],[1366,768],[1440,900],[1920,1080]]) {
  test('Build 03 retry and witness at '+width,async ({ browser,baseURL })=>{
    test.setTimeout(60000);
    const mobile = width<=390;
    const context = await browser.newContext({baseURL,viewport:{width,height},hasTouch:mobile,isMobile:mobile,
      reducedMotion:'no-preference'});
    const page = await context.newPage();
    const capture = process.env.BUILD03_CAPTURE==='1';
    const shot = async (name: string) => {
      if (!capture) return;
      mkdirSync(destination,{recursive:true});
      await page.screenshot({path:destination+'/'+name+'-'+width+'.png'});
    };
    try {
      await page.goto('/');
      await expect(page.getByRole('heading',{name:'Is it safe to try again?'})).toBeVisible();
      await shot('opening');
      const demo = page.getByRole('button',{name:'Run the demo',exact:true});
      if (mobile) await demo.tap(); else { await demo.focus(); await page.keyboard.press('Enter'); }
      const register = page.getByRole('button',{name:'Register',exact:true});
      await register.click();
      await expect(page.locator('#portal-status')).toContainText('Request timed out');
      await shot('timeout');
      const retry = page.getByRole('button',{name:'Try Again',exact:true});
      if (mobile) await retry.tap(); else await retry.press('Space');
      await expect(page.locator('#portal-status')).toHaveText('Request processed');
      await expect(page.getByRole('button',{name:'Run comparison',exact:true})).toBeDisabled();
      await page.getByRole('button',{name:'Confirm interpretation',exact:true}).click();
      await page.getByRole('button',{name:'Run comparison',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Regression',exact:true})).toBeVisible();
      const witness = page.getByRole('button',{name:'at most one confirmation job',exact:true});
      await expect(witness).toBeVisible();
      await expect(page.getByRole('row',{name:'Bookings 1 1',exact:true})).toBeVisible();
      await expect(page.getByRole('row',{name:'Confirmation jobs 1 2',exact:true})).toBeVisible();
      await expect(page.getByText('Email delivery unknown',{exact:true})).toBeVisible();
      await shot('comparison');
      const visible = [page.getByRole('heading',{name:'Regression',exact:true}),witness,page.getByRole('row',{name:'Confirmation jobs 1 2',exact:true}),
        page.getByRole('button',{name:'Open witness'}),page.getByText('Email delivery unknown',{exact:true})];
      for(const item of visible) {
        const box = await item.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y+box!.height).toBeLessThanOrEqual(height);
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      expect(await witness.evaluate(element=>{
        const box=element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
      })).toBe(true);
      await witness.press('Enter');
      await expect(page.getByRole('dialog').getByRole('heading',{name:'One booking. Two jobs queued.',exact:true})).toBeVisible();
      await expect(page.locator('[data-witness-record]')).toHaveCount(2);
      await shot('witness');
      await page.keyboard.press('Escape');
      await expect(witness).toBeFocused();
      if (mobile) {
        const replay = page.getByRole('button',{name:'Replay',exact:true});
        // Native dialog close queues a close event. A user can focus another control before it fires.
        await witness.press('Enter');
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.evaluate(async()=>{
          const dialog = document.querySelector<HTMLDialogElement>('#inspector')!;
          const next = document.querySelector<HTMLButtonElement>('[data-mobile-tab="replay"]')!;
          await new Promise<void>(resolve=>{
            dialog.addEventListener('close',()=>resolve(),{once:true});
            dialog.close();
            next.focus();
          });
        });
        await expect(replay).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(replay).toHaveAttribute('aria-pressed','true');
        await expect(page.getByRole('region',{name:'Matched outcome'})).toBeHidden();
        const slider = page.getByRole('slider',{name:'Execution step'});
        await expect(slider).toBeVisible();
        await slider.press('Home');
        await slider.press('ArrowRight');
        await expect(slider).toHaveValue('2');
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
        await shot('replay');
      }
      if (width===1440) {
        await page.getByRole('button',{name:'Jump to divergence'}).click();
        await page.getByRole('dialog').getByRole('button',{name:'Source',exact:true}).click();
        await expect(page.locator('#excerpt')).toContainText('src/fixture.ts');
        await page.keyboard.press('Escape');
        const slider = page.getByRole('slider',{name:'Execution step'});
        await slider.press('Home');
        await expect(page.locator('#step')).toContainText('Summary shows the settled outcome');
        await slider.press('ArrowRight');
        await expect(slider).toHaveValue('2');
        await page.getByRole('button',{name:'Play',exact:true}).click();
        await page.getByRole('button',{name:'Pause',exact:true}).click();
        await page.getByRole('button',{name:'Show outcome'}).click();
        await page.getByRole('button',{name:'Clean rerun'}).click();
        await expect(page.getByText('Fresh storage used for rerun')).toBeVisible();
        await page.getByRole('button',{name:'Guidance',exact:true}).click();
        await page.getByLabel('at most one confirmation job',{exact:true}).uncheck();
        await page.getByRole('button',{name:'Confirm interpretation'}).click();
        await page.getByRole('button',{name:'Run comparison'}).click();
        await expect(page.getByRole('heading',{name:'No alert',exact:true})).toBeVisible();
        await expect(page.locator('mark')).toHaveCount(0);
        await expect(page.getByRole('row',{name:'Confirmation jobs 1 2',exact:true})).toBeVisible();
        await page.getByRole('combobox',{name:'Candidate',exact:true}).selectOption('A');
        await page.getByRole('button',{name:'Run comparison'}).click();
        await expect(page.getByRole('row',{name:'Confirmation jobs 1 1',exact:true})).toBeVisible();
        await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'});
        await page.evaluate(()=>{document.body.style.zoom='2';});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
        await expect(page.getByRole('button',{name:'Clean rerun'})).toBeVisible();
        if(capture) await page.screenshot({path:destination+'/reduced-forced-colors-1440.png',fullPage:true});
      }
    } finally { await context.close(); }
  });
}

test('engineer reviews the library map, separates reported spans and runs authoritative comparison',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Run the demo',exact:true}).click();
  await page.getByRole('button',{name:'Source analysis',exact:true}).click();
  await page.getByRole('combobox',{name:'Source project',exact:true}).selectOption('library-runtime');
  await page.getByRole('button',{name:'Analyse source',exact:true}).click();
  const compare = page.getByRole('button',{name:'Compare versions',exact:true});
  await expect(compare).toBeDisabled();
  await page.getByRole('button',{name:'Confirm draft workflow',exact:true}).click();
  await expect(page.getByText('Manifest confirmed against the current source digest.')).toBeVisible();
  await expect(compare).toBeDisabled();
  await page.getByLabel('Confirm this guidance claim for the reviewed map').check();
  const comparisonResponse=page.waitForResponse(response=>
    new URL(response.url()).pathname==='/source-analysis/transfer' && response.request().method()==='POST',
    {timeout:15_000});
  await compare.click();
  const response=await comparisonResponse;
  expect(response.ok()).toBe(true);
  expect((await response.json()).finding).toBe('Regression');
  await expect(page.locator('#transfer-result')).toContainText('Regression');
  await expect(page.locator('#transfer-result')).toContainText('at most one pickup notice · Refuted');
  await expect(page.locator('#transfer-result')).toContainText('Reported spans without ledger readback · Unresolved comparison');
  await page.getByText('Attach offline OTLP evidence',{exact:true}).click();
  const trace = {resourceSpans:[{scopeSpans:[{spans:[{
    traceId:'112233445566778899aabbccddeeff00',spanId:'1122334455667788',
    name:'private-browser-trace-marker-03',startTimeUnixNano:'1800000000000000001',endTimeUnixNano:'1800000000000000008',status:{code:1}
  }]}]}]};
  await page.getByLabel('OTLP JSON file').setInputFiles({ name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(trace)) });
  await page.getByRole('button',{name:'Attach evidence',exact:true}).click();
  await expect(page.locator('#otlp-result')).toContainText('Durable commit unknown');
  await expect(page.locator('#otlp-result')).not.toContainText('private-browser-trace-marker-03');
  if(process.env.BUILD03_CAPTURE==='1') {
    await page.setViewportSize({width:1440,height:900});
    mkdirSync(destination,{recursive:true});
    await page.screenshot({path:destination+'/source-transfer-full-1440.png',fullPage:true});
  }
});
