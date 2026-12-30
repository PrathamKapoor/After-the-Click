/** Real loopback frontend and genuine CLI report, never seeded browser response. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright';
const dir=resolve(process.env.ATC_UX_CAPTURE_DIR??'test-results/build54-impact');mkdirSync(dir,{recursive:true});
const reportPath=process.env.ATC_IMPACT_REPORT;if(!reportPath)throw Error('Set ATC_IMPACT_REPORT to a real CLI report');const report=JSON.parse(readFileSync(reportPath,'utf8'));
const base='http://127.0.0.1:4174';
const server=spawn(process.execPath,['scripts/serve-judge.mjs'],{env:{...process.env,PORT:'4174',ATC_LOCAL_DEMO:'1'},stdio:['ignore','pipe','pipe']});
const result=[];let logs='',browser;for(const s of [server.stdout,server.stderr])s.on('data',d=>logs+=String(d));
try{
 for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error('Server exited');if(await fetch(base+'/api/version').then(r=>r.ok).catch(()=>false))break;await sleep(200)}
 browser=await chromium.launch({headless:true,...(process.env.ATC_CHROMIUM_PATH?{executablePath:process.env.ATC_CHROMIUM_PATH}:{})});
 for(const [width,height] of [[320,568],[360,800],[390,844],[768,1024],[1024,768],[1366,768],[1440,900],[1920,1080]]){
  const p=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});const errors=[];p.on('pageerror',e=>errors.push(String(e)));await p.goto(base);await p.getByRole('button',{name:'Sign in with Google'}).waitFor();assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await p.screenshot({path:join(dir,'landing-'+width+'.png')});
  await p.getByRole('button',{name:'Run live investigation'}).click();await p.getByText('Comparison complete: Regression.').waitFor();await p.waitForFunction(()=>document.activeElement?.id==='comparison-result');const first=await p.locator('.snapshot-counts').boundingBox();assert(first.y>=0&&first.y+first.height<=height);await p.screenshot({path:join(dir,'result-'+width+'.png')});
  const panel=p.locator('#release-impact');await panel.getByLabel('Local release-impact report (JSON)').setInputFiles(reportPath);await panel.getByRole('heading',{name:'Release impact report'}).waitFor();await p.waitForFunction(()=>document.activeElement?.textContent==='Release impact report');assert.match(await panel.innerText(),/not independently authenticated/);assert.match(await panel.innerText(),/not evaluated/i);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await p.screenshot({path:join(dir,'impact-'+width+'.png')});
  await panel.getByLabel('Filter obligations').selectOption('omitted');assert.equal(await panel.locator('.impact-list').first().locator('li').count(),report.selection.omitted.length);
  await panel.getByLabel('Filter obligations').selectOption('all');await panel.locator('.impact-list').first().getByRole('button').first().focus();await p.keyboard.press('Enter');
  const path=panel.locator('.impact-path button').first();if(await path.count()){await path.click();await panel.getByLabel('Selected graph node').waitFor();await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Selected graph node');await p.screenshot({path:join(dir,'node-'+width+'.png')})}
  await panel.getByLabel('Filter graph classification').selectOption('UNKNOWN');assert.equal(await panel.locator('.impact-list').last().locator('li').count(),report.nodes.filter(n=>n.classification==='UNKNOWN').length);
  if(width===1440){const c=await p.context().newCDPSession(p);await c.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});assert(await p.evaluate(()=>visualViewport.scale>=1.9));await p.screenshot({path:join(dir,'impact-zoom200.png')});await c.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});await p.setViewportSize({width:720,height:450});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),720)}
  await panel.getByLabel('Local release-impact report (JSON)').setInputFiles({name:'malformed.json',mimeType:'application/json',buffer:Buffer.from('{"version":1}')});await panel.getByRole('alert').waitFor();assert.equal(await panel.getByRole('heading',{name:'Release impact report'}).count(),0);assert.deepEqual(errors,[]);
  result.push({width,height,firstResultBottom:first.y+first.height,impact:'genuine local CLI artifact',selected:report.selection.selectedIds,omitted:report.selection.omitted.length});await p.close();
 }
 const a=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});assert.equal((await a.request.post(base+'/api/auth/sign-up/email',{headers:{origin:base},data:{email:'build54-'+Date.now()+'@local.demo',name:'Build54 engineer',password:'LocalBuild54!TestOnly'}})).status(),200);await a.goto(base);await a.getByRole('button',{name:/^Account:/}).waitFor();
 const panel=a.locator('#release-impact');await panel.getByLabel('Base revision',{exact:true}).fill(report.baseRevision);await panel.getByLabel('Candidate revision',{exact:true}).fill(report.candidateRevision);await panel.getByLabel('Reviewed obligation definitions (JSON array)').fill(JSON.stringify(report.obligations.map(o=>({id:o.id,wording:o.wording,operation:o.operation,sourcePaths:[],reviewedRevision:report.baseRevision}))));
 await panel.getByLabel('Local release-impact report (JSON)').setInputFiles(reportPath);await panel.getByRole('heading',{name:'Release impact report'}).waitFor();await panel.getByLabel('Base revision',{exact:true}).fill('0'.repeat(40));await panel.getByText(/Historical report/).waitFor();
 // Controlled transport abort only; actual imported CLI report remains visible and explicitly historical.
 await a.route('**/api/workspace/release-impact',async r=>{await sleep(1500);await r.abort('failed').catch(()=>{})});await panel.getByRole('button',{name:'Analyze impact'}).click();await panel.getByRole('button',{name:'Stop waiting for analysis'}).click();await panel.getByRole('alert').filter({hasText:'not rollback'}).waitFor();await pNoop();await a.screenshot({path:join(dir,'stale-stopped.png')});await a.unrouteAll();await a.close();
 result.push({signedIn:'real local auth',stale:true,cancellation:'controlled transport abort, no rollback assertion'});
}catch(e){console.error(e);result.push({failed:String(e)});process.exitCode=1}finally{writeFileSync(join(dir,'results.json'),JSON.stringify(result,null,2));writeFileSync(join(dir,'server.log'),logs);await browser?.close();server.kill()}
async function pNoop(){await sleep(1700)}
