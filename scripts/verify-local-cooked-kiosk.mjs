// Real on-demand acceptance: launch the CLI, use two browser contexts, obtain two
// independent four-case captures through the visible button, restart and inspect.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createInterface} from 'node:readline';
import {chromium} from '@playwright/test';
const [prepared,output]=process.argv.slice(2);assert.ok(output,'Usage: node scripts/verify-local-cooked-kiosk.mjs PREPARED_SNAPSHOT NEW_OUTPUT_DIRECTORY');
const captureDir=resolve(output);await mkdir(captureDir,{recursive:false});const stateDir=await mkdtemp(join(tmpdir(),'atc-local-kiosk-'));let browser,child,exited;
const origin=async port=>{
 child=spawn(process.execPath,['scripts/serve-local-cooked.mjs',resolve(prepared),stateDir,...(port?[port]:[])],{stdio:['ignore','pipe','pipe']});exited=once(child,'exit');exited.catch(()=>{});
 let err='';child.stderr.on('data',x=>{err=(err+x).slice(-800);});
 const lines=createInterface({input:child.stdout});try{const [line]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(90000)}),exited.then(()=>{throw Error('Local kiosk did not start: '+err);})]);const m=line.match(/^Private local Cooked investigation: (http:\/\/127\.0\.0\.1:\d+)$/);assert.ok(m);return m[1];}finally{lines.close();}
};
const stop=async()=>{if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await exited;}child=null;};
try{
 let base=await origin();browser=await chromium.launch({headless:true});const record=process.env.ATC_RECORD_COOKED==='1';const ca=await browser.newContext({viewport:{width:1280,height:720},...(record?{recordVideo:{dir:captureDir,size:{width:1280,height:720}}}:{})}),cb=await browser.newContext({viewport:{width:390,height:844}}),a=await ca.newPage(),b=await cb.newPage();const errors=[],expectedRestartDisconnects=[];let restarting=false;
 for(const page of [a,b]){page.on('pageerror',e=>errors.push(String(e)));page.on('console',msg=>{if(msg.type()!=='error')return;const location=msg.location().url;const event={message:msg.text(),path:location.startsWith(base)?location.slice(base.length):location};if(restarting&&event.path==='/api/current'&&event.message==='Failed to load resource: net::ERR_CONNECTION_REFUSED')expectedRestartDisconnects.push(event);else errors.push(event);});}
 await Promise.all([a.goto(base),b.goto(base)]);const start=Date.now();await a.getByRole('button',{name:'Run live investigation'}).click();
 await a.waitForFunction(()=>document.getElementById('status').textContent.startsWith('running:'));
 await b.getByRole('button',{name:'Run live investigation'}).click();
 await b.waitForFunction(()=>document.getElementById('status').textContent.startsWith('queued:'));
 const ar=await(await ca.request.get(base+'/api/current')).json(),br=await(await cb.request.get(base+'/api/current')).json();assert.notEqual(ar.runId,br.runId);assert.equal(br.completedCases.length,0);
 await b.screenshot({path:join(captureDir,'second-session-queued-mobile.png')});
 await a.reload();await a.waitForFunction(()=>document.querySelectorAll('tbody tr').length>=1,{},{timeout:240000});await a.screenshot({path:join(captureDir,'first-live-progress.png')});
 await a.waitForFunction(()=>document.getElementById('status').textContent.startsWith('complete:'),{},{timeout:240000});
 const firstMs=Date.now()-start;await a.screenshot({path:join(captureDir,'first-complete.png')});if(record){await a.locator('summary').click();await a.locator('pre').scrollIntoViewIfNeeded();await a.waitForTimeout(750);await a.locator('h1').scrollIntoViewIfNeeded();await a.locator('summary').click();}
 await b.waitForFunction(()=>document.getElementById('status').textContent.startsWith('complete:'),{},{timeout:240000});const bothMs=Date.now()-start;
 await b.screenshot({path:join(captureDir,'second-complete-mobile.png')});
 const get=async ctx=>(await ctx.request.get(base+'/api/current')).json().then(async x=>x);
 const left=await get(ca),right=await get(cb);assert.deepEqual(left.report.cases.map(x=>x.after),[1,2,null,1]);assert.deepEqual(right.report.cases.map(x=>x.ledger?.totalRupees??null),[699,1398,null,699]);
 assert.notEqual(left.runId,right.runId);assert.equal(new Set([...left.report.cases,...right.report.cases].map(x=>x.correlation)).size,8);
 const ids=new Set(left.report.cases.flatMap(x=>x.records.map(r=>r.id)));assert.ok(right.report.cases.every(x=>x.records.every(r=>!ids.has(r.id))));
 const selectedPort=new URL(base).port;restarting=true;await stop();base=await origin(selectedPort);restarting=false;await a.reload();assert.deepEqual((await get(ca)).report,left.report);assert.deepEqual((await get(cb)).report,right.report);
 await b.getByRole('button',{name:'Reset my run'}).click();await b.waitForFunction(()=>document.getElementById('status').textContent.startsWith('idle:'));assert.equal((await get(ca)).status,'complete');assert.equal((await get(cb)).report,null);
 assert.equal(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
 const artifact={mode:'actual-private-loopback-browser',browser:browser.version(),left:left.report,right:right.report,firstMs,bothMs,reopenedWithoutDispatch:true,resetDidNotChangeOtherSession:true,unexpectedConsoleOrPageErrors:errors,expectedRestartDisconnects};
 await writeFile(join(captureDir,'two-session-results.json'),JSON.stringify(artifact,null,2)+'\n');if(record){const vid=a.video();await ca.close();await vid.saveAs(join(captureDir,'private-cooked-live.webm'));await vid.delete();}console.log(JSON.stringify({status:'pass',firstMs,bothMs,revisions:[left.report.sourceRevision,right.report.sourceRevision],cases:8,isolated:true,persisted:true,expectedRestartDisconnects:expectedRestartDisconnects.length,unexpectedErrors:errors}));
}finally{await browser?.close();await stop();await rm(stateDir,{recursive:true,force:true});}
