/** Silent actual browser screen capture frames, suitable for ffmpeg encoding. */
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const dest=process.env.ATC_FRAME_DIR;if(!dest||!process.env.ATC_IMPACT_REPORT)throw Error('Set frame directory and genuine impact report path');
mkdirSync(dest,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.ATC_CHROMIUM_PATH});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'no-preference'});
 let frames=0,active=true;const capture=(async()=>{while(active){await page.screenshot({path:join(dest,String(++frames).padStart(5,'0')+'.png')});await sleep(100)}})();
 try{
  await page.goto(process.env.ATC_BASE_URL??'http://127.0.0.1:4174');await page.getByRole('button',{name:'Run live investigation'}).waitFor();await sleep(1100);
  await page.getByRole('button',{name:'Run live investigation'}).click();await page.getByText('Comparison complete: Regression.').waitFor();await sleep(1700);
  await page.getByRole('button',{name:/Open evidence/}).click();await sleep(1700);await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'No trusted evidence'}).click();await page.getByText('Comparison complete: Unresolved comparison.').waitFor();await sleep(1400);
  const panel=page.locator('#release-impact');await panel.getByLabel('Local release-impact report (JSON)').setInputFiles(process.env.ATC_IMPACT_REPORT);await panel.getByRole('heading',{name:'Release impact report'}).waitFor();await sleep(2000);
  await panel.getByLabel('Filter obligations').selectOption('omitted');await sleep(1600);await panel.getByLabel('Filter obligations').selectOption('all');await panel.locator('.impact-path button').first().click();await sleep(1900);
 }finally{active=false;await capture;writeFileSync(join(dest,'capture.json'),JSON.stringify({frames,width:390,height:844,approximateIntervalMs:100,actualBrowser:true,audio:false}))}
}finally{await browser.close()}
