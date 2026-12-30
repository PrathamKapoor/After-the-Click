/**
 * Test the production-built judge, using the browser entry point a judge sees.
 * npm --prefix judge-web run build
 * node judge-web/build59-journey-check.mjs NEW_OUTPUT_DIRECTORY
 * ATC_CHROMIUM_PATH may point to an installed Chromium. Do not use a hosted URL.
 */
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
const root=fileURLToPath(new URL('../',import.meta.url));const out=resolve(process.argv[2]||'build59-judge-evidence');
await mkdir(out,{recursive:false});
const reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['scripts/serve-judge.mjs'],{cwd:root,env:{...process.env,PORT:String(port),ATC_LOCAL_DEMO:'1'},stdio:['ignore','pipe','pipe']});let logs='';for(const s of [child.stdout,child.stderr])s.on('data',d=>{logs=(logs+d).slice(-200000)});
const summary={schema:1,runStarted:new Date().toISOString(),revision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),browser:null,entries:[],screens:[],errors:[],intentionalTransportFailures:[],limitations:['Local synthetic browser action timings are not a human comprehension test.','Cold is a new browser context, not a cold machine, process or hosted deployment.','CSS contrast samples are targeted, not an exhaustive accessibility audit.']};let b;
const screenshot=async(page,name)=>{await page.screenshot({path:join(out,name+'.png')});summary.screens.push(name+'.png')};
const receipt=p=>p.locator('#comparison-result .provenance dt').filter({hasText:/^Run receipt$/}).locator('xpath=following-sibling::dd').textContent();
async function run(p,button,previous=''){
  const start=performance.now();await button.focus();await button.press('Enter');
  await p.waitForFunction(prior=>{const o=document.querySelector('#comparison-result');const label=[...(o?.querySelectorAll('dt')??[])].find(x=>x.textContent==='Run receipt');return o&&document.activeElement===o&&o.querySelector('.run-meta')?.textContent.includes('Current result')&&label?.nextElementSibling?.textContent!==prior},previous);
  return {clickToFocusedReceiptMs:Math.round(performance.now()-start),receipt:(await receipt(p))?.trim()};
}
function contrast(bg,fg){const rgb=s=>s.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);const lum=s=>rgb(s).reduce((v,x,i)=>v+x*[.2126,.7152,.0722][i],0);const a=lum(bg),b=lum(fg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)}
try{
  for(let n=0;n<120;n++){if(await fetch(base+'/api/version').then(r=>r.ok,()=>false))break;await sleep(100)}
  b=await chromium.launch({headless:true,...(process.env.ATC_CHROMIUM_PATH?{executablePath:process.env.ATC_CHROMIUM_PATH}:{})});
  summary.browser=b.version();const ids=new Set();const widths=[[320,568],[360,800],[390,844],[768,1024],[1024,768],[1366,768],[1440,900],[1920,1080]];
  for(const [width,height] of widths){
    const page=await b.newPage({viewport:{width,height},reducedMotion:'reduce'});const errors=[];
    page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    const t0=performance.now();await page.goto(base);const cta=page.getByRole('button',{name:'Run live investigation',exact:true});await cta.waitFor();const ctaReadyMs=Math.round(performance.now()-t0);const proof=await page.locator('.atc-landing__proof-strip').boundingBox();assert(proof&&proof.y+proof.height<=height+1,'Illustrative counts visible at '+width+'x'+height+': '+JSON.stringify(proof));await screenshot(page,'hero-'+width);
    const cold=await run(page,cta);assert(!ids.has(cold.receipt));ids.add(cold.receipt);
    const timeToReceipt=Math.round(performance.now()-t0);const output=page.getByRole('region',{name:'Comparison result'});assert.match(await output.locator('h3').innerText(),/One extra confirmation job/);const counts=await output.locator('.snapshot-counts strong').allTextContents();assert.deepEqual(counts,['1','2']);
    assert(await output.getByRole('region',{name:'Primary observed difference'}).isVisible());const geometry=await output.locator('.snapshot-counts').boundingBox();assert(geometry && geometry.y>=-1&&geometry.y+geometry.height<=height+1);
    await screenshot(page,'difference-'+width);const warm=await run(page,page.getByRole('button',{name:'Run comparison',exact:true}),cold.receipt);assert.notEqual(cold.receipt,warm.receipt);
    await output.getByRole('button',{name:'Open evidence'}).focus();await page.keyboard.press('Enter');const dialog=page.getByRole('dialog');await dialog.waitFor();assert.match(await dialog.innerText(),/Observed count/);await page.keyboard.press('Escape');assert.equal(await dialog.count(),0);
    await output.getByRole('button',{name:'Replay',exact:true}).click();const lanes=page.getByRole('region',{name:'Synchronized witness lanes'});await lanes.waitFor();
    const next=page.getByRole('button',{name:'Next trace event'});await next.focus();await next.press('Enter');assert.match(await lanes.locator('h4').innerText(),/event 2/);
    await page.getByRole('button',{name:'First difference',exact:true}).click();await lanes.scrollIntoViewIfNeeded();assert.equal(await lanes.getByRole('columnheader').count(),3);assert.equal(await lanes.getByRole('rowheader').count(),3);
    const replay=page.getByRole('region',{name:'Paired execution replay'});await replay.getByRole('button',{name:'Play',exact:true}).click();await replay.getByRole('button',{name:'Pause',exact:true}).click();const paused=await lanes.locator('h4').textContent();await sleep(850);assert.equal(await lanes.locator('h4').textContent(),paused);
    await screenshot(page,'timeline-'+width);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('main *')].map(e=>({tag:e.tagName,c:e.className,text:e.textContent?.slice(0,65),parent:e.parentElement?.className,end:e.getBoundingClientRect().right})).filter(x=>x.end>innerWidth+1).slice(0,16))));
    const colors=await page.evaluate(()=>{const t=getComputedStyle(document.querySelector('.judge-lanes-table thead th'));return {fg:t.color,bg:getComputedStyle(document.querySelector('.judge-lanes')).backgroundColor}});const ratio=contrast(colors.bg,colors.fg);assert(ratio>=4.5);
    const mid=await run(page,page.getByRole('button',{name:'No trusted evidence',exact:true}),warm.receipt);assert.deepEqual(await output.locator('.snapshot-counts strong').allTextContents(),['Unknown','Unknown']);assert.match(await output.getByLabel('Recommendation for this run').textContent(),/Do not advise/);
    const cv=await run(page,page.getByRole('button',{name:'Possible fix',exact:true}),mid.receipt);assert.notEqual(cv.receipt,mid.receipt);
    if(width===1440){
      const session=await page.context().newCDPSession(page);await session.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});assert(await page.evaluate(()=>visualViewport.scale>=1.99));await screenshot(page,'zoom-200');await session.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});await page.setViewportSize({width:720,height:450});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),720);await page.setViewportSize({width,height});
    }
    await page.getByRole('combobox',{name:'Candidate release'}).selectOption('C');assert(await output.getByText('Previous result · historical',{exact:true}).isVisible());assert(await output.getByRole('button',{name:'Export JSON'}).isDisabled());
    await page.reload();assert.equal(await page.locator('#comparison-result').count(),0);await page.getByText('No comparison executed yet.',{exact:true}).waitFor();
    let recordedContrast=null;
    if(process.env.ATC_ALLOW_MISSING_CAPTURE!=='1'){
      const panel=page.locator('#cooked-journey');await panel.getByRole('button',{name:'Open recorded Cooked cases'}).click();await panel.getByRole('heading',{name:'Casebook: four isolated runs'}).waitFor();
      const d=panel.getByRole('button',{name:'CASE D Isolated repair'});await d.focus();await d.press('Enter');await panel.getByText('Unaffected control',{exact:true}).waitFor();
      assert.equal(await panel.locator('.journey-metrics strong').last().textContent(),'₹699');
      const contrastSample=await d.evaluate(el=>{const s=getComputedStyle(el);return {bg:s.backgroundColor,fg:s.color}});recordedContrast=Number(contrast(contrastSample.bg,contrastSample.fg).toFixed(2));assert(recordedContrast>=4.5);
      await panel.locator('.journey-detail').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));await screenshot(page,'repair-'+width);
      await panel.getByText('Inspect case receipt and records',{exact:true}).click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await panel.getByRole('button',{name:'CASE C Evidence withheld',exact:true}).click();assert.deepEqual((await panel.locator('.journey-metrics strong').allTextContents()).slice(1),['Unknown','Unknown']);
    }
    assert.deepEqual(errors,[]);summary.entries.push({width,height,motion:'reduced',cold,warm,navigationToCtaReadyMs:ctaReadyMs,firstNavigationThroughReceiptMs:timeToReceipt,focusedCounts:counts,keyboardDialog:true,pausedReplay:true,withheld:true,historical:true,refreshResets:true,textContrast:Number(ratio.toFixed(2)),recordedContrast,runtimeErrors:errors});await page.close();
  }
  const p=await b.newPage({viewport:{width:1280,height:800},reducedMotion:'no-preference'});await p.goto(base);const section=p.locator('#cooked-journey');const open=section.getByRole('button',{name:'Open recorded Cooked cases'});await open.click();
  if(await section.getByRole('alert').waitFor({timeout:550}).then(()=>true,()=>false)){
    const error=await section.getByRole('alert').innerText();assert.equal(await section.locator('.journey-metrics').count(),0);
    if(process.env.ATC_ALLOW_MISSING_CAPTURE!=='1')throw new Error('No verified Cooked capture: '+error);summary.entries.push({casebook:'absent, fails closed; needs integrated rerun',error});
  }else{
    await section.getByRole('heading',{name:'Casebook: four isolated runs'}).waitFor();const t=performance.now();
    assert.equal(await section.getByRole('button',{name:/CASE B Seeded defect/i}).getAttribute('aria-pressed'),'true');
    const caseRows=[];for(const key of ['A','B','C','D']){await section.getByRole('button',{name:new RegExp('^CASE '+key+' ')}).click();const metrics=await section.locator('.journey-metrics strong').allTextContents();caseRows.push({key,metrics});if(key==='C')assert.deepEqual(metrics.slice(1),['Unknown','Unknown']);await screenshot(p,'case-'+key)}
    await section.getByText('Compare original defect and isolated repair',{exact:true}).click();await section.getByRole('table',{name:'Recorded original defect and repair comparison'}).waitFor();
    const downloadPromise=p.waitForEvent('download');await section.getByRole('link',{name:'Download the recorded casebook JSON'}).click();const dl=await downloadPromise;const bytes=await readFile(await dl.path());const hash=createHash('sha256').update(bytes).digest('hex');const actual=JSON.parse(bytes);
    assert.equal(actual.mode,'recorded-local');assert.equal(actual.cases.length,4);
    summary.entries.push({casebook:'four cases; exact downloaded bytes',caseRows,downloadSha256:hash,inspectedBCDtoRepairMs:Math.round(performance.now()-t)});
    await p.reload();await p.route('**/evidence/cooked-journey-v1.json',async route=>route.fulfill({contentType:'application/json',body:JSON.stringify({...actual,runId:'stale-recorded-run'})}));await open.click();await section.getByRole('alert').filter({hasText:/does not match/}).waitFor();assert.equal(await section.locator('.journey-metrics').count(),0);assert.equal(await section.getByRole('link',{name:/Download/}).count(),0);summary.entries.push({mismatchedRecordedBytes:'rejected; no results or export'});await p.unrouteAll();
  }
  let pending,releaseStop;const seen=new Promise(resolve=>{pending=resolve});const stopGate=new Promise(resolve=>{releaseStop=resolve});
  await p.route('**/api/compare',async route=>{if(route.request().method()==='POST'){pending();await stopGate;await route.abort().catch(()=>{})}else await route.continue()});
  try{await p.getByRole('button',{name:'Run live investigation',exact:true}).click();await seen;const stop=p.getByRole('button',{name:'Stop waiting'});await stop.focus();await stop.press('Enter');await p.getByText(/No current verdict was accepted/).waitFor();assert.equal(await p.locator('#comparison-result').count(),0);}
  finally{releaseStop();await p.unrouteAll({behavior:'wait'})}
  summary.intentionalTransportFailures.push('User stops waiting for a deliberately held response; no accepted result');
  await p.close();const timed=await b.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'});await timed.goto(base);
  // Hold the browser transport beyond the actual app deadline. No product timer
  // is replaced, and the delayed test response is discarded rather than invented.
  await timed.route('**/api/compare',async route=>{if(route.request().method()==='POST'){await sleep(31500);await route.abort().catch(()=>{})}else await route.continue()});
  const deadlineStarted=performance.now();await timed.getByRole('button',{name:'Run live investigation',exact:true}).click();
  await timed.getByText(/timed out. Try again/).waitFor({timeout:39000}).catch(async e=>{throw Error(String(e)+'; rendered status: '+await timed.locator('.status-line').innerText())});const actualDeadline=Math.round(performance.now()-deadlineStarted);assert(actualDeadline>=29500);assert.equal(await timed.locator('#comparison-result').count(),0);
  await timed.unrouteAll({behavior:'wait'});const recovered=await run(timed,timed.getByRole('button',{name:'Run comparison',exact:true}));assert(recovered.receipt);
  summary.intentionalTransportFailures.push({case:'Actual 30s timeout left no verdict; fresh real retry succeeded',elapsedMs:actualDeadline});await timed.close();
  summary.status='passed';
}catch(e){summary.status='failed';summary.errors.push(String(e));console.error(e);process.exitCode=1}
finally{summary.completedAt=new Date().toISOString();await writeFile(join(out,'results.json'),JSON.stringify(summary,null,2));await writeFile(join(out,'server.log'),logs);await b?.close();child.kill();console.log(summary.status,summary.entries.length+' checks/viewport groups',out)}
