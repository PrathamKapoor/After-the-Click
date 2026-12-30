/** Capture original silent, local browser interaction. Never use a hosted endpoint.
 * Usage (after a fresh production build): node judge-web/build64-capture.mjs NEW_DIRECTORY
 * Browser executable override: ATC_CHROMIUM_PATH. Requires Playwright's ffmpeg or compatible system build.
 * Pauses in this script are editorial reading time AFTER content is rendered, not app processing time. */
import {chromium} from 'playwright';
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,writeFile,rename} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {once} from 'node:events';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url)),out=resolve(process.argv[2]||'build64-browser-capture');
await mkdir(out,{recursive:false});const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(r=>reservation.close(r));const base='http://127.0.0.1:'+port;
const preview=spawn(process.execPath,['scripts/serve-judge.mjs'],{cwd:root,env:{...process.env,PORT:String(port),ATC_LOCAL_DEMO:'1'},stdio:['ignore','pipe','pipe']});let server='';for(const s of [preview.stdout,preview.stderr])s.on('data',d=>server=(server+d).slice(-32000));let b;
const ledger={revision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),startedAt:new Date().toISOString(),source:'original local browser footage, synthetic sessions only, no real orders or payments',videoFormat:'silent webm, 1600x900',shots:[],media:[],status:'incomplete'};
async function clip(name,action){if(process.env.ATC_CAPTURE_SCENES&&!process.env.ATC_CAPTURE_SCENES.split(',').includes(name))return;const ctx=await b.newContext({viewport:{width:1600,height:900},reducedMotion:'reduce',recordVideo:{dir:out,size:{width:1600,height:900}}});try{
 const p=await ctx.newPage();p.setDefaultTimeout(15000);const t0=performance.now();const shot=async(key,title,hold=3300)=>{const t=Math.round(performance.now()-t0);await p.screenshot({path:join(out,key+'.png')});ledger.shots.push({file:name+'.webm',shot:key,title,afterPageCreatedMs:t,readingHoldMs:hold});await wait(hold)};
 const align=async(locator)=>{await locator.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));};await action(p,shot,align);
 const video=p.video();await ctx.close();await rename(await video.path(),join(out,name+'.webm'));ledger.media.push(name+'.webm');
 }finally{await ctx.close().catch(()=>{})}}
try{
 for(let n=0;n<150;n++){if(await fetch(base+'/api/version').then(r=>r.ok,()=>false))break;await wait(100)}
 b=await chromium.launch({headless:true,...(process.env.ATC_CHROMIUM_PATH?{executablePath:process.env.ATC_CHROMIUM_PATH}:{})});ledger.chromium=b.version();
 await clip('01-cooked-recorded-cases',async(p,shot,align)=>{
  await p.goto(base+'/#cooked-journey');const section=p.locator('#cooked-journey');await align(section);await shot('01-cooked-question','Synthetic ₹699 Cooked order. Recorded local execution, not a live order.');
  await section.getByRole('button',{name:'Open recorded Cooked cases'}).click();await section.getByRole('heading',{name:'Casebook: four isolated runs'}).waitFor();
  for(const [id,title] of [['A','A: actual local readback, one ticket and one separately simulated debit.'],['B','B: seeded regression; same visible retry, different durable consequences.'],['C','C: final readback withheld. No ticket count or amount is inferred.'],['D','D: same retry schedule after an isolated repair.']]){
    await section.getByRole('button',{name:new RegExp('^CASE '+id+' ')}).click();await align(section.locator('.journey-surface'));await shot('02-cooked-'+id,title,4000)}
  await section.getByText('Compare original defect and isolated repair',{exact:true}).click();await align(section.locator('.journey-diff'));
  await shot('03-cooked-repair','Original B and isolated D remain separate, with a different-owner control.',4800);
 });
 await clip('02-workshop-live-run',async(p,shot,align)=>{
  await p.goto(base);const cta=p.getByRole('button',{name:'Run live investigation'});await cta.waitFor();await shot('04-workshop-start','Live anonymous Workshop: a separate synthetic application.');await cta.click();
  const result=p.getByRole('region',{name:'Comparison result'});await result.getByRole('heading',{name:'One extra confirmation job'}).waitFor();await align(result);await shot('05-live-difference','Fresh Workshop request. One versus two confirmation jobs; email delivery unknown.',4500);
  await result.getByRole('button',{name:'Open evidence'}).click();await p.getByRole('dialog').waitFor();await shot('06-live-records','Separate readback and witness rows for this receipt.',3500);await p.keyboard.press('Escape');
  await result.getByRole('button',{name:'Replay',exact:true}).click();await p.getByRole('button',{name:'First difference',exact:true}).click();const lanes=p.getByRole('region',{name:'Synchronized witness lanes'});await align(lanes);await shot('07-live-trace','Sequence alignment, last portal event and independent record linkage.',3500);
  await p.getByRole('button',{name:'No trusted evidence',exact:true}).click();await result.getByText('Unresolved comparison',{exact:true}).first().waitFor();await align(result);await shot('08-live-abstain','New live Workshop run. Withheld readback means unknown, not zero.');
 });
 await clip('03-local-workspace',async(p,shot,align)=>{
  const sign=await p.request.post(base+'/api/auth/sign-up/email',{headers:{origin:base},data:{email:'capture-'+Date.now()+'@local.demo',password:'LocalSyntheticCapture8!',name:'Demo engineer'}});
  assert.equal(sign.status(),200,await sign.text());const spaces=await (await p.request.get(base+'/api/workspace/overview')).json();const personal=spaces.workspaces.find(x=>x.kind==='personal').id;
  const name='Synthetic pickup desk';const res=await p.request.post(base+'/api/workspace/workspaces/'+personal+'/projects',{data:{name}});assert.equal(res.status(),201,await res.text());const project=await res.json();
  const source=await p.request.post(base+'/api/workspace/projects/'+project.id+'/source',{data:{origin:'upload',files:[{path:'package.json',content:'{"scripts":{"start":"node server.js"},"dependencies":{"express":"^4.0.0"}}'},{path:'server.js',content:"import express from 'express';const app=express();\napp.post('/tickets',(req,res)=>{db.prepare('INSERT INTO pickups(id,request_id) VALUES(?,?)').run('1',req.body.request_id);res.send('Request processed. Please try again');});\napp.listen(3000);"}]}});assert.equal(source.status(),201,await source.text());
  await p.goto(base+'/#workspace');await p.getByRole('button',{name,exact:true}).click();const h=p.getByRole('heading',{name:'Source-derived configuration draft'});await h.waitFor();await align(h);await shot('09-local-proposal','Actual synthetic authenticated local workspace; a source proposal remains editable, not authority.',4400);
  await p.getByRole('button',{name:'Use editable proposal'}).click();await p.getByText('Source-derived draft copied.',{exact:false}).waitFor();await shot('10-local-review','Apply an editable proposal for human review. This is not an approved experiment.',3500);
  // The approved obligation still has no approved executor binding. Its persisted
  // plan may refuse or stop unresolved; never turn it into a successful test.
  const review=p.locator('#review-promise');await review.getByRole('button',{name:'Propose obligations from the current snapshot'}).click();
  const first=review.locator('li').first();await first.getByRole('button',{name:'Approve',exact:true}).click();await first.getByRole('button',{name:'Investigate',exact:true}).click();
  const decision=p.getByRole('region',{name:'Durable adaptive decision'});await decision.waitFor();await align(decision);await shot('11-local-decision','Actual persisted planning decision. No approved executor binding; planning does not prove an effect.',3500);
 });ledger.status='passed';
}catch(e){ledger.error=String(e);console.error(e);process.exitCode=1}
finally{await b?.close();preview.kill();await writeFile(join(out,'capture-ledger.json'),JSON.stringify(ledger,null,2));await writeFile(join(out,'preview.log'),server);console.log(ledger.status,out)}
