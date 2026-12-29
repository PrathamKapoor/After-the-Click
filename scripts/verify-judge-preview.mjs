/** Independent end-to-end acceptance against the built, loopback-only judge wrapper. */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createJudgeRequest, judgeDefaults } from '../src/judge-contract.ts';

const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation,'listening');
const port=reservation.address().port;
await new Promise(resolve=>reservation.close(resolve));
const base=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['scripts/serve-judge.mjs'],{
  env:{...process.env,PORT:String(port)}, stdio:['ignore','pipe','pipe']
});
let logs='';
for (const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{logs=(logs+chunk).slice(-12000)});
let browser, context;
async function compare(input) {
  const request=await createJudgeRequest({...judgeDefaults,...input},context,crypto.randomUUID(),1);
  const response=await fetch(`${base}/api/compare`,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(15000)
  });
  assert.equal(response.status,200,JSON.stringify(input));
  return response.json();
}
async function receipt(page) {
  return page.locator('#comparison-result .provenance dt').filter({hasText:/^Run receipt$/})
    .locator('xpath=following-sibling::dd').evaluateAll(nodes=>nodes[0]?.textContent?.trim()??null);
}
async function result(page, expected, previousReceipt) {
  const output=page.getByRole('region',{name:'Comparison result'});
  await output.waitFor({timeout:20000});
  // A previous result can remain visible with the same verdict while its replacement
  // is executing. Require the current marker and a fresh server-generated receipt.
  await output.getByText('Current result',{exact:true}).waitFor({timeout:20000});
  if(previousReceipt!==undefined) {
    await page.waitForFunction(previous=>{
      const label=[...document.querySelectorAll('#comparison-result .provenance dt')].find(el=>el.textContent?.trim()==='Run receipt');
      const id=label?.nextElementSibling?.textContent?.trim();
      return !!id&&id!=='Not supplied'&&id!==previous;
    },previousReceipt,{timeout:20000});
  }
  const id=await receipt(page);
  assert.match(id??'',/^[0-9a-f-]{36}$/i,'current outcome must bind a real comparison receipt');
  await output.getByText(expected,{exact:true}).first().waitFor({timeout:20000});
  assert.equal(await output.locator('.stale-banner').count(),0);
  assert.equal(await output.getByRole('button',{name:/Export JSON/}).isEnabled(),true);
  return output;
}
async function runCurrent(page, expected) {
  const previousReceipt=await receipt(page);
  await page.getByRole('button',{name:'Run comparison'}).click();
  return result(page,expected,previousReceipt);
}
try {
  let version;
  for(let i=0;i<80;i++) {
    if(child.exitCode!==null) throw new Error(`Preview exited ${child.exitCode}`);
    try { const response=await fetch(`${base}/api/version`,{signal:AbortSignal.timeout(500)}); if(response.ok){version=await response.json();break;} } catch {}
    await sleep(200);
  }
  assert.equal(version?.status,'ok','local judge server readiness');
  let cleanRevision;
  try {
    const options={encoding:'utf8',stdio:['ignore','pipe','ignore']};
    if(!execFileSync('git',['status','--porcelain','--untracked-files=normal'],options).trim())
      cleanRevision=execFileSync('git',['rev-parse','HEAD'],options).trim();
  } catch { /* Extracted source snapshots cannot attest a Git revision. */ }
  if(cleanRevision) {
    assert.equal(version.sourceRevision,cleanRevision);
    assert.equal(version.sourceRevisionOrigin,'local-git');
  } else {
    assert.equal(version.sourceRevision,null,'dirty checkout or source snapshot must never claim the HEAD revision');
    assert.equal(version.sourceRevisionOrigin,'unavailable');
  }
  context=await (await fetch(new URL('/api/compare',base))).json();
  const broken=await compare({baseline:'A',candidate:'B',schedule:'saved',repeats:2});
  assert.equal(broken.comparison.finding,'Regression');
  assert.deepEqual(broken.releases.map(r=>r.counts),[{booking:1,job:1},{booking:1,job:2}]);
  assert.equal(broken.delivery,'Unknown');
  assert.equal(broken.evidence.retained,false);
  for(const release of broken.releases) assert.equal(new Set(release.result.runs.map(r=>r.id)).size,2);
  for(const input of [{baseline:'A',candidate:'A',schedule:'saved'},{baseline:'A',candidate:'B',schedule:'closed'},{baseline:'A',candidate:'C',schedule:'late_stop'}]) {
    const control=await compare(input); assert.equal(control.comparison.finding,'No alert');
    assert.deepEqual(control.releases.map(r=>r.counts),[{booking:1,job:1},{booking:1,job:1}]);
    assert.notEqual(control.comparisonId,broken.comparisonId);
  }
  const withheld=await compare({baseline:'A',candidate:'B',schedule:'saved',withhold:true});
  assert.equal(withheld.comparison.finding,'Unresolved comparison');
  assert.equal(withheld.evidence.mode,'withheld');
  for (const release of withheld.releases) {
    assert.equal(release.counts,null);
    for(const run of release.result.runs){ assert.deepEqual(run.records,[]); assert.deepEqual(run.ledgerReads,[]); }
  }
  for(const input of [{baseline:'not-a-build'},{repeats:500},{withhold:'true'}]) {
    const res=await fetch(`${base}/api/compare`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    assert.ok(res.status>=400&&res.status<500,`Invalid parameters returned HTTP ${res.status}`);
  }
  console.log('PASS: local HTTP evidence/controls/abstention/validation');
  browser=await chromium.launch({headless:true,...(process.env.ATC_CHROMIUM_PATH?{executablePath:process.env.ATC_CHROMIUM_PATH}:{})});
  for (const reducedMotion of ['no-preference','reduce']) {
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion});
    await page.goto(base,{waitUntil:'networkidle'});
    const canvas=page.locator('.atc-landing canvas');
    await canvas.waitFor({state:'attached'});
    const a=await canvas.evaluate(el=>el.toDataURL());
    await sleep(800);
    const b=await canvas.evaluate(el=>el.toDataURL());
    assert.equal(a===b,reducedMotion==='reduce','canvas motion must honor motion preferences');
    const before=await page.locator('.atc-landing__chapter').evaluate(el=>el.style.getPropertyValue('--chapter-limb-shift'));
    await page.evaluate(()=>window.scrollTo({top:700,behavior:'instant'}));
    await sleep(200);
    const after=await page.locator('.atc-landing__chapter').evaluate(el=>el.style.getPropertyValue('--chapter-limb-shift'));
    assert.equal(before===after,reducedMotion==='reduce','scroll motion must honor motion preferences');
    const favicon=await page.locator('link[rel="icon"]').getAttribute('href');
    const icon=await page.request.get(new URL(favicon,base).href);
    assert.equal(icon.status(),200);
    assert.match(await icon.text(),/one action, divergent evidence/);
    await page.close();
  }
  console.log('PASS: idle orbital motion, scroll choreography, reduced motion and favicon');
  {
    const page=await browser.newPage({reducedMotion:'reduce'});
    await page.goto(base);
    await page.route('**/api/compare', async route=>{
      if(route.request().method()!=='POST') return route.continue();
      const body=route.request().postDataJSON();
      const parameters={...body.parameters,effects:['booking']};
      const alternate=await createJudgeRequest(parameters,context,body.requestId,body.generation);
      const response=await route.fetch({postData:alternate});
      const subset=await response.json();
      assert.equal(subset.comparison.finding,'No alert');
      assert.deepEqual(subset.executed.effects,['booking']);
      await route.fulfill({response,json:subset});
    });
    await page.getByRole('button',{name:'Run comparison'}).click();
    await page.locator('#comparison-result, .status-line.error-message').first().waitFor();
    const current=await page.getByText('Current result',{exact:true}).count();
    const exportButton=page.getByRole('button',{name:/Export JSON/});
    const canExport=await exportButton.count() && await exportButton.isEnabled();
    if(current) console.log((await page.locator('#comparison-result').innerText()).slice(0,900));
    assert.equal(current,0,'a genuine booking-only response cannot certify the full request');
    assert.ok(!canExport,'a scope-mismatched comparison cannot be exported');
    await page.unrouteAll({behavior:'wait'});
    await page.getByRole('combobox',{name:'Reviewed scope',exact:true}).selectOption('booking');
    await page.getByRole('combobox',{name:'Repetitions'}).selectOption('3');
    const subset=await runCurrent(page,'No alert');
    assert.match(await subset.innerText(),/Untested scope: Confirmation jobs/);
    assert.match(await subset.innerText(),/3 repetitions · counts from first repetition/);
    assert.equal(await subset.getByRole('button',{name:/Confirmation jobs/}).count(),0);
    assert.equal(await subset.getByText('at most one confirmation job',{exact:true}).count(),0);
    const downloadEvent=page.waitForEvent('download');
    await subset.getByRole('button',{name:/Export JSON/}).press('Enter');
    assert.equal((await downloadEvent).suggestedFilename(),'after-the-click-comparison.json');
    console.log('PASS: rejected substituted scope, intentional subset and keyboard snapshot export');
    await page.close();
  }
  for(const viewport of [{width:1440,height:900},{width:390,height:844}]) {
    const page=await browser.newPage({viewport,reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const failedAssets=[];page.on('response',response=>{if(response.status()>=400&&['script','stylesheet'].includes(response.request().resourceType())) failedAssets.push(`${response.status()} ${response.url()}`)});
    await page.goto(base,{waitUntil:'networkidle'});
    const output=await runCurrent(page,'Regression');
    const table=page.getByRole('table',{name:'Observed results of reference and candidate releases'});
    assert.equal(await table.isVisible(),true);
    assert.equal(await table.locator('.record-glyphs i').count(),5,'glyphs must represent actual reference/candidate ledger counts');
    const jobs=output.getByRole('button',{name:/Confirmation jobs/});
    await jobs.first().click();
    const dialog=page.getByRole('dialog'); await dialog.waitFor();
    await page.keyboard.press('Escape'); await dialog.waitFor({state:'hidden'});
    assert.equal(await jobs.first().evaluate(el=>document.activeElement===el),true,'closing evidence restores focus');
    await page.getByRole('combobox',{name:'Candidate release'}).selectOption('A');
    await page.locator('.stale-banner').waitFor();
    await runCurrent(page,'No alert');
    await page.getByRole('combobox',{name:'Candidate release'}).selectOption('B');
    await page.getByRole('switch',{name:/Withhold trusted readback/}).check();
    await runCurrent(page,'Unresolved comparison');
    assert.equal(await table.locator('.record-glyphs i').count(),0,'withheld evidence must never display guessed record glyphs');
    if(viewport.width===1440) {
      // Execute a real request, hold its response, supersede it, then release the old response.
      let releaseOld, markOld, winningReceipt;
      const oldReady=new Promise(resolve=>{markOld=resolve});
      const gate=new Promise(resolve=>{releaseOld=resolve});
      let held=false;
      await page.route('**/api/compare',async route=>{
        if(route.request().method()==='POST'&&!held) {
          held=true;
          try { const response=await route.fetch(); markOld(); await gate; await route.fulfill({response}); }
          catch(error) { markOld(); if(!/aborted|closed|intercepted|Invalid Interception/i.test(String(error))) throw error; }
        } else await route.continue();
      });
      await page.getByRole('switch',{name:/Withhold trusted readback/}).uncheck();
      await page.getByRole('button',{name:'Run comparison'}).click();
      try {
        await Promise.race([oldReady,sleep(10000).then(()=>{throw new Error('First comparison was not intercepted')})]);
        await page.getByRole('combobox',{name:'Candidate release'}).selectOption('A');
        await runCurrent(page,'No alert');
        winningReceipt=await receipt(page);
      } finally { releaseOld(); }
      await page.unrouteAll({behavior:'wait'});
      await result(page,'No alert');
      assert.equal(await receipt(page),winningReceipt,'superseded response must not change the winning receipt');
      // A structurally valid server response with absent/mismatched execution binding
      // must never be promoted to the user's current selection or exported as such.
      for(const changeEcho of [data=>{delete data.executed;},data=>{data.executed.schedule='closed';}]) {
        await page.route('**/api/compare',async route=>{
          if(route.request().method()!=='POST') return route.continue();
          const response=await route.fetch(); const data=await response.json();
          changeEcho(data);await route.fulfill({response,json:data});
        });
        await page.getByRole('combobox',{name:'Candidate release'}).selectOption('B');
        await page.getByRole('button',{name:'Run comparison'}).click();
        await page.locator('.status-line.error-message').waitFor({timeout:15000});
        assert.equal(await page.getByRole('region',{name:'Comparison result'}).getByText('Current result',{exact:true}).count(),0);
        assert.equal(await page.getByRole('button',{name:/Export JSON/}).count(),0);
        await page.unrouteAll({behavior:'wait'});
        await runCurrent(page,'Regression');
      }
    }
    const library=page.locator('#library-replay');
    await library.getByRole('button',{name:'Evaluate recorded library run'}).click();
    const libraryResult=library.getByRole('region',{name:'Library replay result'});
    await libraryResult.getByRole('heading',{name:'Regression'}).waitFor();
    assert.match(await libraryResult.innerText(),/Observed 1 vs 2/);
    await library.getByRole('combobox',{name:/Library read budget/}).selectOption('0');
    await library.getByRole('button',{name:'Evaluate recorded library run'}).click();
    await libraryResult.getByRole('heading',{name:'Unresolved comparison'}).waitFor();
    assert.doesNotMatch(await libraryResult.innerText(),/library-saved-\d-row/);
    const gallery=page.locator('.gallery-surface');
    await gallery.scrollIntoViewIfNeeded();
    const galleryImage=gallery.locator('img');
    await galleryImage.waitFor();
    await galleryImage.evaluate(image=>image.decode());
    assert.ok(await galleryImage.evaluate(image=>image.naturalWidth>0),'recorded screenshot decodes');
    const oldImage=await galleryImage.getAttribute('src');
    await page.getByRole('button',{name:'Next screenshot'}).click();
    assert.notEqual(await galleryImage.getAttribute('src'),oldImage);
    await galleryImage.evaluate(image=>image.decode());
    assert.ok(await galleryImage.evaluate(image=>image.naturalWidth>0));
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);
    assert.equal(overflow,false,`page overflows at ${viewport.width}px`);
    assert.deepEqual(errors,[]); assert.deepEqual(failedAssets,[]);
    await page.close(); console.log(`PASS: ${viewport.width}px browser evidence, current/stale state, controls and focus`);
  }
} catch(error) {
  console.error(logs); throw error;
} finally {
  await browser?.close();
  if(child.exitCode===null) {child.kill('SIGTERM'); await Promise.race([once(child,'exit'),sleep(2000)]);}
}
