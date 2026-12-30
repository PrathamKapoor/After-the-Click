/** Build 47 visual and interaction acceptance against built loopback product. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync,mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright';
const dir=process.env.ATC_UX_CAPTURE_DIR?resolve(process.env.ATC_UX_CAPTURE_DIR):mkdtempSync(join(tmpdir(),'atc-build47-'));
mkdirSync(dir,{recursive:true});
const base='http://127.0.0.1:4174';
const server=spawn(process.execPath,['scripts/serve-judge.mjs'],{env:{...process.env,PORT:'4174',ATC_LOCAL_DEMO:'1'},stdio:['ignore','pipe','pipe']});
let logs='';for(const stream of [server.stdout,server.stderr]) stream.on('data',x=>{logs+=String(x)});
const results=[];let browser;
const pass=(name,detail)=>{results.push({name,status:'PASSED',detail});console.log('PASS',name,JSON.stringify(detail))};
const skip=(name,detail)=>{results.push({name,status:'NOT EXECUTED',detail});console.log('NOT EXECUTED',name,detail)};
const cap=(p,name)=>p.screenshot({path:join(dir,name+'.png')});
try{
 let ready=false;for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error('Preview stopped '+server.exitCode);try{if((await fetch(base+'/api/version',{signal:AbortSignal.timeout(500)})).ok){ready=true;break}}catch{}await sleep(200)}assert(ready);
 browser=await chromium.launch({headless:true,...(process.env.ATC_CHROMIUM_PATH?{executablePath:process.env.ATC_CHROMIUM_PATH}:{})});
 for(const [width,height] of [[320,568],[390,844],[768,1024],[1366,768],[1440,900],[1920,1080]]){
  const p=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});const errors=[];p.on('pageerror',e=>errors.push(String(e)));
  await p.goto(base);await p.getByRole('button',{name:'Sign in with Google'}).waitFor();
  await cap(p,'landing-'+width);
  const header=await p.evaluate(()=>({doc:document.documentElement.scrollWidth,actions:document.querySelector('.atc-landing__header-actions').getBoundingClientRect().right}));assert.equal(header.doc,width);assert(header.actions<=width+1);
  await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement?.textContent?.trim()),'Skip to live comparison');
  await p.keyboard.press('Enter');assert.equal(await p.evaluate(()=>document.activeElement?.id),'workbench-heading');
  await p.getByRole('button',{name:'Run live investigation'}).focus();await p.keyboard.press('Enter');
  await p.getByText('Comparison complete: Regression.').waitFor();
  await p.waitForFunction(()=>document.activeElement?.id==='comparison-result');
  const row=await p.evaluate(()=>{const r=document.querySelector('.snapshot-counts').getBoundingClientRect(),o=document.querySelector('#comparison-result').getBoundingClientRect();return {width:innerWidth,height:innerHeight,resultY:o.top,comparisonY:r.top,comparisonBottom:r.bottom,focus:document.activeElement.id,counts:[...document.querySelectorAll('.snapshot-counts strong')].map(e=>e.innerText)}});
  assert.deepEqual(row.counts,['1','2']);assert(row.comparisonY>=0&&row.comparisonBottom<=height,'Actual counts must be fully visible in the first result viewport: '+JSON.stringify(row));pass(width+'×'+height+' real first-result viewport',row);await cap(p,'result-'+width);
  await p.getByRole('button',{name:'Open evidence',exact:false}).click();await p.getByRole('dialog').waitFor();await p.keyboard.press('Escape');assert.equal(await p.getByRole('dialog').count(),0);
  await p.getByRole('button',{name:'Replay',exact:true}).click();
  await p.getByLabel('Filter reported events').selectOption('retry');assert((await p.locator('.graph-node').count())>0);await p.locator('.graph-node').first().focus();await p.keyboard.press('Enter');assert.equal(await p.locator('.graph-node').first().getAttribute('aria-pressed'),'true');
  await p.getByLabel('Filter reported events').selectOption('unknown');assert((await p.locator('.graph-node').count())>0||await p.getByText('No events match this filter.',{exact:false}).count()>0);
  await p.getByLabel('Filter reported events').selectOption('source');await cap(p,'graph-'+width);
  await p.getByRole('button',{name:'Support',exact:true}).click();assert.match(await p.locator('.perspective-panel').innerText(),/do not assume a real user should retry/i);
  await p.getByRole('combobox',{name:'Candidate release',exact:true}).selectOption('A');assert.equal(await p.getByRole('button',{name:'Open evidence',exact:false}).isEnabled(),false);assert.equal(await p.getByRole('button',{name:'Export JSON'}).isEnabled(),false);
  await p.getByRole('button',{name:'No trusted evidence'}).click();await p.getByText('Comparison complete: Unresolved comparison.').waitFor();assert.match(await p.locator('.snapshot-counts').innerText(),/Unknown/);assert.match(await p.locator('.finding-first').innerText(),/Cannot conclude/);
  await cap(p,'unresolved-'+width);assert.deepEqual(errors,[]);pass(width+' graph filter, keyboard evidence, support, historical state and unknown',true);
  if(width===1440){
    const client=await p.context().newCDPSession(p);await client.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});
    assert(await p.evaluate(()=>visualViewport.scale>=1.9));await cap(p,'zoom-200-percent');await client.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});await p.setViewportSize({width:720,height:450});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),720);await cap(p,'zoom-equivalent-layout-720');pass('200% visual viewport and equivalent 720px reflow',true);
  }
  await p.close();
 }
 const pending=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});await pending.goto(base);await pending.getByText('No comparison executed yet.').waitFor();await cap(pending,'empty');
 // Controlled network failures only: the successful comparison above always came from the real API.
 await pending.route('**/api/compare',async r=>{if(r.request().method()==='POST'){await sleep(1500);await r.abort('failed').catch(()=>null)}else await r.continue()});
 await pending.getByRole('button',{name:'Run live investigation'}).click();await pending.getByText(/Comparing the selected releases/).waitFor();await cap(pending,'loading');
 await pending.getByRole('button',{name:'Stop waiting'}).click();await pending.getByText(/Stopped waiting for comparison/).waitFor();assert.equal(await pending.locator('#comparison-result').count(),0);await cap(pending,'stopped-waiting');pass('cancel waiting rejects late network result',true);
 await pending.getByRole('button',{name:'Run comparison',exact:true}).click();await pending.getByText('No current verified result.').waitFor();assert.equal(await pending.locator('#comparison-result').count(),0);await cap(pending,'network-failure');pass('controlled network failure and no current verified result',true);await pending.close();
 // Signed-in UI: use real local authorization endpoints, not hosted credentials.
 const a=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const signup=await a.request.post(base+'/api/auth/sign-up/email',{headers:{origin:base},data:{email:'b47-'+Date.now()+'@local.demo',password:'LocalBuild47!TestOnly',name:'Build47 long local test name for header'}});
 assert.equal(signup.status(),200,await signup.text());
 const overview=await (await a.request.get(base+'/api/workspace/overview')).json(),workspace=overview.workspaces.find(x=>x.kind==='personal').id;
 const name='Long local project name '+('ProjectLongWithoutSpaces'.repeat(3));
 const project=await (await a.request.post(base+'/api/workspace/workspaces/'+workspace+'/projects',{data:{name}})).json();
 const source=await a.request.post(base+'/api/workspace/projects/'+project.id+'/source',{data:{origin:'upload',files:[{path:'package.json',content:'{"scripts":{"start":"node server.js"},"dependencies":{"express":"^4.0.0"}}'},{path:'server.js',content:"const express=require('express'); const app=express();\napp.post('/bookings', (req,res)=>{db.prepare('INSERT INTO bookings (id,correlation_key) VALUES (?,?)').run('1',req.body.request_id);res.send('Request processed. Please try again');});\napp.listen(3000);"}]}});assert.equal(source.status(),201,await source.text());
 await a.goto(base);await a.getByRole('button',{name:/^Account:/}).waitFor();await a.getByRole('button',{name,exact:true}).click();await a.getByRole('combobox',{name:'Draft mapping candidate'}).waitFor();await a.getByRole('combobox',{name:'Draft mapping candidate'}).selectOption({index:1});await a.getByRole('button',{name:'Confirm mapping',exact:true}).waitFor();
 await a.reload();await a.getByRole('button',{name,exact:true}).waitFor();await a.getByRole('button',{name:'Confirm mapping',exact:true}).waitFor();assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth),390);pass('authorized project selection and draft progress restored after reload; long text',true);await cap(a,'onboarding-restored');
 const latest=await (await a.request.get(base+'/api/workspace/projects/'+project.id+'/source')).json();
 if(latest.proposal){
  await a.getByRole('heading',{name:'Source-derived configuration draft'}).waitFor();await a.getByRole('button',{name:'Use editable proposal'}).click();await a.getByText('Source-derived draft copied.',{exact:false}).waitFor();assert.equal(await a.getByRole('button',{name:'Approve reviewed binding'}).count(),0);await cap(a,'actual-source-proposal');pass('real server-generated draft and explicit edit-only application',latest.proposal.revisionDigest);
 }else if(process.env.ATC_REQUIRE_PROPOSAL==='1')throw Error('Required proposal is absent from latest source response');else skip('automatic source proposal','Backend integration absent from this isolated frontend checkout');
 const runners=await a.request.get(base+'/api/workspace/projects/'+project.id+'/runners');
 if(runners.ok()){await a.getByText('No registered runner for this project.',{exact:false}).waitFor();pass('server-observed empty runner status',true)}else skip('runner registration summary','Backend route not integrated in this checkout');
 // Actual invalid file test: no evidence or report fabricated.
 const fileInput=a.locator('#remediation input[type=file]');await fileInput.setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"schemaVersion":99}')});await a.getByRole('alert').filter({hasText:'Unsupported remediation report'}).waitFor();pass('malformed remediation artifact rejected',true);
 if(process.env.ATC_REMEDIATION_REPORT){await fileInput.setInputFiles(process.env.ATC_REMEDIATION_REPORT);await a.getByText(/Reported status:/).waitFor();await a.locator('#remediation').scrollIntoViewIfNeeded();await cap(a,'remediation-report');pass('actual local remediation artifact displayed as imported report',true)}else skip('valid remediation artifact','No actual Build46 artifact supplied to this run');
 await a.close();
 if(process.env.ATC_RECORD_VIDEO==='1'){
  try{const context=await browser.newContext({viewport:{width:1280,height:720},reducedMotion:'no-preference',recordVideo:{dir:join(dir,'video'),size:{width:1280,height:720}}});const p=await context.newPage();await p.goto(base);await sleep(700);await p.getByRole('button',{name:'Run live investigation'}).click();await p.getByText('Comparison complete: Regression.').waitFor();await sleep(1400);await p.getByRole('button',{name:'Open evidence',exact:false}).click();await sleep(1800);await p.keyboard.press('Escape');await p.getByRole('button',{name:'Replay',exact:true}).click();await p.locator('.graph-node').first().click();await sleep(1200);await p.getByRole('button',{name:'No trusted evidence'}).click();await p.getByText('Comparison complete: Unresolved comparison.').waitFor();await sleep(1500);const v=p.video();await context.close();const path=await v.path();pass('actual local browser walkthrough video',path)}
  catch(e){skip('actual local browser walkthrough video',String(e))}
 }
}catch(error){results.push({name:'remaining acceptance',status:'FAILED',detail:String(error)});console.error(error);process.exitCode=1}
finally{writeFileSync(join(dir,'results.json'),JSON.stringify(results,null,2));writeFileSync(join(dir,'server.log'),logs);await browser?.close();server.kill();console.log('Evidence:',dir)}
