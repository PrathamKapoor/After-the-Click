import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.ts';
import { finished } from './test-client.ts';

test('process termination leaves incomplete evidence and a clean linked rerun', { timeout: 15000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(),'click-interrupted-'));
  const child = fork(fileURLToPath(new URL('./interruption-worker.ts',import.meta.url)),[dir],{stdio:['ignore','ignore','inherit','ipc']});
  let restarted: ReturnType<typeof createApp> | undefined;
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child,'exit');
      child.kill();
      await exited;
    }
    await restarted?.close();
    rmSync(dir,{recursive:true,force:true});
  });
  let [{url}] = await once(child,'message');
  let cookie = '';
  const call = (path: string,data?: object) => fetch(url+path,{
    method:data?'POST':'GET',headers:{cookie,'content-type':'application/json'},body:data?JSON.stringify(data):undefined
  });
  async function login() {
    cookie = (await call('/sessions',{account:'engineer'})).headers.get('set-cookie')!.split(';')[0];
  }
  await login();
  const claim = await (await call('/claims/confirm',{workflow:'workshop',effects:['booking','job'],schedules:['saved']})).json();
  const held = once(child,'message');
  const result = await (await call('/comparisons',{key:'interrupted',baseline:'A',candidate:'B',claim:claim.id,repeats:1})).json();
  assert.deepEqual((await held)[0],{held:true});
  const path = '/comparisons/'+result.id;
  const running = await (await call(path)).json();
  assert.equal(running.status,'running');
  assert.equal(running.progress.completed,1);
  const partial = readdirSync(dir).filter(file=>file.endsWith('.sqlite') && file!=='workspace.sqlite');
  assert.equal(partial.length,1);
  const exited = once(child,'exit');
  child.kill();
  await exited;
  restarted = createApp(dir);
  url = await restarted.listen();
  await login();
  const interrupted = await (await call(path)).json();
  assert.equal(interrupted.status,'incomplete');
  assert.equal(interrupted.finding,undefined);
  const rerun = await (await call(path+'/rerun',{key:'new-run'})).json();
  const complete = await finished(() => call('/comparisons/'+rerun.id));
  assert.equal(complete.parent,result.id);
  assert.equal(complete.finding,'Regression');
  assert.ok([complete.baseline.runs[0],complete.candidate.runs[0]].every(run=>!partial.includes(run.id+'.sqlite')));
});