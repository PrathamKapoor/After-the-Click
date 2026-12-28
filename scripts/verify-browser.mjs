import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const directory=resolve(process.env.ATC_PLAYWRIGHT_DIR ?? mkdtempSync(join(tmpdir(),'atc-verify-browser-')));
mkdirSync(directory,{recursive:true});
const started=performance.now();
const server=fork('src/main.ts',[],{
  env:{...process.env,PORT:'0',DEMO_DIR:directory},stdio:['ignore','pipe','inherit','ipc'],windowsHide:true
});
const serverExit=once(server,'exit');
const lines=createInterface({input:server.stdout});
let browser;
const deadline=AbortSignal.timeout(30_000);
try {
  const [line]=await Promise.race([
    once(lines,'line',{signal:deadline}),
    serverExit.then(([code])=>{throw new Error(`App exited before browser startup (${code}).`);})
  ]);
  const address=/http:\/\/127\.0\.0\.1:(\d+)$/.exec(line);
  if (!address) throw new Error('App startup did not report its isolated loopback port.');
  const health=await fetch(address[0]+'/health',{signal:deadline});
  if (!health.ok || (await health.json()).status!=='ok') throw new Error('App health probe failed.');
  console.log(`Local health ready in ${Math.round(performance.now()-started)} ms.`);
  browser=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test',...process.argv.slice(2)],{
    stdio:'inherit',windowsHide:true,env:{...process.env,ATC_MANAGED_TEST_SERVER:'1',
      ATC_PLAYWRIGHT_DIR:directory,AFTER_CLICK_TEST_PORT:address[1]}
  });
  const [code]=await once(browser,'exit');
  process.exitCode=code ?? 1;
} finally {
  if (browser && browser.exitCode===null) browser.kill();
  if (server.connected) server.send('shutdown');
  const closed=await Promise.race([serverExit.then(()=>true),delay(15_000,false,{ref:false})]);
  if (!closed) {
    console.error('Isolated app did not exit after graceful shutdown.');
    server.kill();
    process.exitCode ||= 1;
  }
  lines.close();
}
