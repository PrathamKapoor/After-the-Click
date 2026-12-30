/** Real loopback browser acceptance for Build 39. Run after npm run build:judge from repo root.
 * ATC_CHROMIUM_PATH may point to a compatible Chromium when bundled browser unavailable.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
const evidenceDir=process.env.ATC_UX_CAPTURE_DIR?resolve(process.env.ATC_UX_CAPTURE_DIR):mkdtempSync(join(tmpdir(),'atc-ux39-'));
mkdirSync(evidenceDir,{recursive:true});
const reserve=createServer();reserve.listen(4174,'127.0.0.1');await once(reserve,'listening');
const port=reserve.address().port;await new Promise(done=>reserve.close(done));
const base='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['scripts/serve-judge.mjs'],{env:{...process.env,PORT:String(port),ATC_LOCAL_DEMO:'1'},stdio:['ignore','pipe','pipe']});
let serverLog='';
for(const stream of [server.stdout,server.stderr])stream.on('data',c=>{serverLog+=String(c)});
let browser;const tests=[];
const record=(name,value)=>{tests.push({name,pass:true,value});console.log('PASS',name,JSON.stringify(value))};
try {
 let ready=false;for(let i=0;i<60;i++){try{if((await fetch(base+'/api/version',{signal:AbortSignal.timeout(500)})).ok){ready=true;break}}catch{}await sleep(200)}assert(ready);
 browser=await chromium.launch({headless:true,...(process.env.ATC_CHROMIUM_PATH?{executablePath:process.env.ATC_CHROMIUM_PATH}:{})});
 for(const width of (process.env.ATC_UX_SIGNED_ONLY==='1'?[]:[320,390,768,1440,1920])){
  const p=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});const errors=[];p.on('pageerror',e=>errors.push(String(e)));
  await p.goto(base);await p.getByRole('button',{name:'Sign in with Google'}).waitFor();
  const geometry=await p.evaluate(()=>{const box=s=>document.querySelector(s).getBoundingClientRect();return {width:innerWidth,document:document.documentElement.scrollWidth,headerRight:box('.atc-landing__header-actions').right,menuRight:box('.atc-landing__menu-trigger').right,proofChildren:[...document.querySelectorAll('.atc-landing__proof-strip-grid>div')].map(el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,scroll:el.scrollWidth,client:el.clientWidth}))}});
  assert.equal(geometry.document,width);assert(geometry.headerRight<=width+1);assert(geometry.menuRight<=width+1);assert(geometry.proofChildren.every(c=>c.scroll<=c.client+1));
  await p.screenshot({path:join(evidenceDir,'after-hero-'+width+'.png')});record('signed-out header + proof fits '+width,geometry);
  if(width<=768){const menu=p.getByRole('button',{name:'Open navigation'});await menu.focus();await p.keyboard.press('Enter');await p.getByRole('button',{name:'Close navigation'}).waitFor();await p.keyboard.press('Escape');assert(await menu.evaluate(el=>document.activeElement===el));record('keyboard mobile menu '+width,true)}
  await p.getByRole('button',{name:'Run live investigation'}).focus();await p.keyboard.press('Enter');
  await p.getByText('Comparison complete: Regression.').waitFor({timeout:20000});
  await p.waitForFunction(()=>{const el=document.querySelector('#comparison-result');return !!el&&document.activeElement===el&&el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().top<innerHeight/2});
  const visibility=await p.evaluate(()=>({scroll:scrollY,resultTop:document.getElementById('comparison-result').getBoundingClientRect().top,focus:document.activeElement.id}));
  assert.match(await p.locator('.finding-first').innerText(),/Regression detected/);record('CTA current result visible + focused '+width,visibility);
  await p.screenshot({path:join(evidenceDir,'after-cta-'+width+'.png')});
  const scope=await p.getByRole('combobox',{name:'Reviewed scope',exact:true}).boundingBox();if(width===320)assert(scope.width>220);
  await p.getByRole('button',{name:'Developer',exact:true}).click();await p.getByRole('button',{name:'execution graph and source references'}).click();const nodes=p.locator('.graph-node');assert((await nodes.count())>1);await nodes.nth(1).click();assert.equal(await nodes.nth(1).getAttribute('aria-pressed'),'true');await p.screenshot({path:join(evidenceDir,'after-graph-'+width+'.png')});
  await p.getByRole('button',{name:'Summary',exact:true}).click();await p.getByRole('button',{name:'Confirmation jobs',exact:true}).click();await p.getByRole('dialog').waitFor();await p.keyboard.press('Escape');assert.equal(await p.getByRole('dialog').count(),0);
  await p.getByRole('button',{name:'Support',exact:true}).click();assert.match(await p.locator('.perspective-panel').innerText(),/do not assume a real user should retry/i);
  const [d]=await Promise.all([p.waitForEvent('download'),p.getByRole('button',{name:'Download report'}).click()]);await d.saveAs(join(evidenceDir,'report-'+width+'.md'));assert.match(readFileSync(join(evidenceDir,'report-'+width+'.md'),'utf8'),/Verdict: \*\*Regression\*\*/);
  await p.getByRole('combobox',{name:'Candidate release',exact:true}).selectOption('A');assert.equal(await p.getByRole('button',{name:'Export JSON'}).isEnabled(),false);assert.equal(await p.getByRole('button',{name:'Download report'}).isEnabled(),false);assert.equal(await p.getByRole('button',{name:'Confirmation jobs',exact:true}).isEnabled(),false);assert.match(await p.locator('.outcome .stale-banner').innerText(),/historical/);
  await p.getByRole('button',{name:'No trusted evidence'}).click();await p.getByText('Comparison complete: Unresolved comparison.').waitFor();assert.match(await p.locator('.finding-first').innerText(),/Cannot conclude/);
  assert.deepEqual(errors,[]);record('graph, evidence, support, Markdown, stale and abstention '+width,true);
  await p.close();
 }
 // Signed-in checks use only the loopback test-only email provider, never hosted identities.
 const account=await browser.newPage({viewport:{width:320,height:900},reducedMotion:'reduce'});
 const signup=await account.request.post(base+'/api/auth/sign-up/email',{headers:{origin:'http://127.0.0.1:4174'},data:{email:'ux39-'+Date.now()+'@local.demo',password:'LocalDemoOnly!123',name:'An unusually long local test user name'}});
 assert.equal(signup.status(),200,await signup.text());
 const overview=await (await account.request.get(base+'/api/workspace/overview')).json();
 const workspace=overview.workspaces.find(s=>s.kind==='personal').id;
 const projectA=await (await account.request.post(base+'/api/workspace/workspaces/'+workspace+'/projects',{data:{name:'Fixture A'}})).json();
 await account.request.post(base+'/api/workspace/workspaces/'+workspace+'/projects',{data:{name:'Fixture B'}});
 const imported=await account.request.post(base+'/api/workspace/projects/'+projectA.id+'/source',{data:{origin:'upload',files:[{path:'example.js',content:"app.post('/bookings', h);\ndb.prepare('INSERT INTO bookings (id) VALUES (?)').run('1');\n"},{path:'fixtures/retry-probe-target.mjs',content:readFileSync('fixtures/retry-probe-target.mjs','utf8')}]}});
 assert.equal(imported.status(),201,await imported.text());
 await account.goto(base);await account.getByRole('button',{name:/^Account:/}).waitFor();
 for(const width of [320,390,768,1440,1920]){await account.setViewportSize({width,height:900});await account.evaluate(()=>scrollTo(0,0));const fit=await account.evaluate(()=>({right:document.querySelector('.atc-landing__header-actions').getBoundingClientRect().right,width:innerWidth}));assert(fit.right<=width+1);await account.screenshot({path:join(evidenceDir,'after-signed-in-'+width+'.png')});record('signed-in header fits '+width,fit)}
 await account.getByRole('button',{name:/^Account:/}).click();await account.getByRole('menuitem',{name:'Open my workspace'}).click();await account.getByRole('button',{name:'Fixture A',exact:true}).click();
 await account.getByRole('combobox',{name:'Draft mapping candidate'}).waitFor();await account.getByRole('combobox',{name:'Draft mapping candidate'}).selectOption({index:1});
 const confirm=account.getByRole('button',{name:'Confirm mapping',exact:true});await confirm.waitFor();let mappings=await (await account.request.get(base+'/api/workspace/projects/'+projectA.id+'/mappings')).json();
 assert.equal(mappings.mappings.length,1);assert.equal(mappings.mappings[0].state,'draft','Selecting a candidate must not approve it');
 await confirm.click();await account.getByRole('button',{name:'Reject mapping',exact:true}).waitFor();
 await account.waitForFunction(()=>[...document.querySelectorAll('.workspace-state')].some(x=>x.textContent==='confirmed'));
 mappings=await (await account.request.get(base+'/api/workspace/projects/'+projectA.id+'/mappings')).json();assert.equal(mappings.mappings[0].state,'confirmed');
 // Complete the visible onboarding flow, without claiming an experiment executed.
 await account.getByRole('button',{name:'Propose obligations from the current snapshot'}).click();
 const approveObligation=account.getByRole('button',{name:'Approve',exact:true}).first();await approveObligation.waitFor();await approveObligation.click();
 await account.waitForFunction(()=>[...document.querySelectorAll('.workspace-state')].some(x=>x.textContent==='approved'));
 const form=account.locator('#binding-form');
 await form.getByLabel('Approved startup argv (JSON array)').fill(JSON.stringify(['node','fixtures/retry-probe-target.mjs']));
 const actualSha=createHash('sha256').update(readFileSync('fixtures/retry-probe-target.mjs')).digest('hex');
 await form.getByLabel(/^SHA-256 of actual experiment script/).fill(actualSha);
 await form.getByLabel('SQLite file relative to disposable run directory').fill('probe.db');
 await form.getByLabel('Table',{exact:true}).fill('bookings');
 await form.getByLabel('Authorized endpoints (one METHOD /path per line)').fill('POST /bookings');
 await form.getByRole('button',{name:'Review authorized experiment'}).click();
 assert.equal(await form.getByRole('button',{name:'Approve reviewed binding'}).isEnabled(),false);
 await form.getByLabel('Authorize reviewed isolated experiment').check();
 await form.getByLabel('Table',{exact:true}).fill('changed');
 assert.equal(await form.getByRole('button',{name:'Approve reviewed binding'}).count(),0);
 await form.getByRole('button',{name:'Review authorized experiment'}).click();
 assert.equal(await form.getByLabel('Authorize reviewed isolated experiment').isChecked(),false);
 await form.getByLabel('Table',{exact:true}).fill('bookings');
 await form.getByRole('button',{name:'Review authorized experiment'}).click();
 await form.getByLabel('Authorize reviewed isolated experiment').check();
 const [bindingResponse]=await Promise.all([account.waitForResponse(r=>r.url().endsWith('/bindings')&&r.request().method()==='POST'),form.getByRole('button',{name:'Approve reviewed binding'}).click()]);
 assert.equal(bindingResponse.status(),201,await bindingResponse.text());
 const sent=bindingResponse.request().postDataJSON();assert.equal(sent.consent,true);assert.deepEqual(JSON.parse(sent.collectorConfig),{version:1,scriptSha256:actualSha,sqlite:{file:'probe.db',table:'bookings',idColumn:'id',correlationColumn:'correlation_key',fresh:true}});
 await form.getByText(/approved for this source revision/).waitFor();
 await account.screenshot({path:join(evidenceDir,'approved-binding-local.png')});
 record('onboarding exact collector binding + explicit consent invalidation',true);
 await form.getByText('Optional advanced loopback HTTP observation (not durable evidence)',{exact:true}).click();
 await form.getByLabel('Enable loopback HTTP observation').check();
 await form.getByLabel('Loopback base URL').fill('https://example.com');
 await form.getByLabel('Authorized POST endpoint').fill('/bookings');
 assert.equal(await form.getByRole('button',{name:'Review authorized experiment'}).isEnabled(),false);
 await form.getByLabel('Loopback base URL').fill('http://127.0.0.1:8080');
 await form.getByLabel('Test JSON body (no credentials)').fill('{"sku":"test-only"}');
 await form.getByRole('button',{name:'Review authorized experiment'}).click();
 await form.getByLabel('Authorize reviewed isolated experiment').check();
 const [httpBinding]=await Promise.all([account.waitForResponse(r=>r.url().endsWith('/bindings')&&r.request().method()==='POST'),form.getByRole('button',{name:'Approve reviewed binding'}).click()]);
 assert.equal(httpBinding.status(),201,await httpBinding.text());assert.deepEqual(JSON.parse(httpBinding.request().postDataJSON().collectorConfig).http,{baseUrl:'http://127.0.0.1:8080',endpoint:'/bookings',correlationField:'request_id',outcomeIdField:'id',body:{sku:'test-only'},timeoutMs:3000});
 record('optional HTTP config guards non-loopback and stores explicit scope without claiming execution',true);
 if(process.env.ATC_UX_BUILD47_CONFIG==='1'){
  await form.getByLabel('HTTP experiment scenario').selectOption('response-loss');
  assert.equal(await form.getByRole('button',{name:'Review authorized experiment'}).isEnabled(),false,'fault adapter must be confirmed');
  await form.getByLabel('Confirm disposable fault adapter').check();
  await form.getByText('Multiple or PostgreSQL readbacks (advanced)',{exact:true}).click();
  await form.getByLabel('Use explicit readbacks array').check();
  const primary={id:'primary',kind:'sqlite',file:'probe.db',table:'bookings',idColumn:'id',correlationColumn:'correlation_key',fresh:true};
  const mirror={...primary,id:'mirror'};
  await form.getByLabel(/^Readbacks JSON array/).fill(JSON.stringify([primary,primary]));
  assert.equal(await form.getByRole('button',{name:'Review authorized experiment'}).isEnabled(),false,'duplicate collector IDs are invalid');
  await form.getByLabel(/^Readbacks JSON array/).fill(JSON.stringify([primary,mirror]));
  await form.getByRole('button',{name:'Review authorized experiment'}).click();
  await form.getByLabel('Authorize reviewed isolated experiment').check();
  const [advancedBinding]=await Promise.all([account.waitForResponse(r=>r.url().endsWith('/bindings')&&r.request().method()==='POST'),form.getByRole('button',{name:'Approve reviewed binding'}).click()]);
  assert.equal(advancedBinding.status(),201,await advancedBinding.text());
  const advancedSent=advancedBinding.request().postDataJSON(), config=JSON.parse(advancedSent.collectorConfig);
  assert.equal(config.sqlite,undefined);assert.deepEqual(config.readbacks,[primary,mirror]);
  assert.equal(config.http.scenario,'response-loss');assert.equal(config.http.faultAdapter,'runner-withhold-after-commit-v1');
  const parser=await import('../src/platform/collector-binding.ts');
  assert.equal(parser.approvedReadbacks(advancedSent.collectorConfig,'local-test-key','/bookings').length,2);
  assert.equal(parser.approvedHttp(advancedSent.collectorConfig,advancedSent.authorizedEndpoints,'local-test-key','/bookings')?.scenario,'response-loss');
  await form.getByLabel('Execution isolation').selectOption('container-required');assert.equal(await form.getByRole('button',{name:'Review authorized experiment'}).isEnabled(),false,'container mode needs explicit image/source and cannot combine with live loopback destination');
  await form.getByLabel('Enable loopback HTTP observation').uncheck();
  // Only validate reviewed declaration: do not start a container or invent a real image digest.
  assert.equal(await form.getByRole('button',{name:'Review authorized experiment'}).isEnabled(),false,'container still missing exact image/source');
  await form.getByLabel('Execution isolation').selectOption('trusted-local');
  record('Build47 multi-readback and injected scenario binding parsed by real integrated backend; container fails closed without explicit details',true);
 }


 await account.getByRole('button',{name:'Fixture B',exact:true}).click();await account.getByText('No mappings yet. Map a discovered candidate to review its execution path.').waitFor();assert.equal(await account.getByRole('button',{name:'Reject mapping',exact:true}).count(),0);
 record('explicit mapping review and project-scope isolation',true);await account.close();
 const normal=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'no-preference'});await normal.goto(base);await normal.getByRole('button',{name:'Run live investigation'}).click();await normal.getByText('Comparison complete: Regression.').waitFor();await normal.waitForFunction(()=>document.getElementById('comparison-result')?.getBoundingClientRect().top>=0&&document.getElementById('comparison-result')?.getBoundingClientRect().top<innerHeight/2);record('normal-motion CTA visible',await normal.evaluate(()=>scrollY));await normal.close();
} catch(error){tests.push({name:'remaining acceptance',pass:false,error:String(error)});console.error(error);process.exitCode=1;} finally {writeFileSync(join(evidenceDir,'after.json'),JSON.stringify(tests,null,2));writeFileSync(join(evidenceDir,'server.log'),serverLog);await browser?.close();server.kill();console.log('Evidence:',evidenceDir)}
