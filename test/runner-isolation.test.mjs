import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildContainerPlan,probeIsolationCapabilities,runIsolatedStep,digestIsolationSource} from '../scripts/runner-isolation.mjs';
function setup(t){
 const src=mkdtempSync(join(tmpdir(),'atc-target-')),work=mkdtempSync(join(tmpdir(),'atc-runner-'));
 t.after(()=>{rmSync(src,{recursive:true,force:true});rmSync(work,{recursive:true,force:true});});
 const image='sha256:'+'a'.repeat(64),isolation={mode:'container-required',image,sourceDir:src,network:'none'};
 const env={ATC_ALLOWED_ISOLATION_TARGETS:JSON.stringify([src]),ATC_ALLOWED_ISOLATION_IMAGES:JSON.stringify([image]),ATC_ALLOWED_ISOLATION_SOURCE_DIGESTS:JSON.stringify({[src]:digestIsolationSource(src)})};
 return {src,work,isolation,env};
}
const budget={remainingMs:4000,maxBufferBytes:4096};
test('container plan is immutable, networkless, resource-bounded and explicitly scoped',t=>{
 if(process.getuid?.()===0||process.platform!=='linux')return t.skip('non-root Linux plan required');
 const {src,work,isolation,env}=setup(t);
 const plan=buildContainerPlan({argv:['node',join(src,'app.js')],timeoutMs:2000},work,budget,isolation,{env,containerName:'atc-test-plan'});
 for(const x of ['--pull','never','--network','none','--read-only','--cap-drop','ALL','--pids-limit','64','--memory','512m','--cpus','1','--rm','--init','--security-opt','no-new-privileges','type=bind,src='+src+',dst=/target,readonly','type=bind,src='+work+',dst=/output','/target/app.js'])assert.ok(plan.args.includes(x),x);
 assert.equal(plan.timeoutMs,2000);assert.equal(plan.maxBufferBytes,4096);
 assert.ok(!plan.args.includes('--privileged'));assert.ok(!plan.args.includes('--env-file'));
});
test('container plan refuses unknown source/image, network and mutable tag',t=>{
 const {work,isolation,env}=setup(t),step={argv:['node','app.js']};
 for(const conf of [{...isolation,network:'host'},{...isolation,image:'node:latest'},{...isolation,sourceDir:tmpdir()}])assert.throws(()=>buildContainerPlan(step,work,budget,conf,{env}));
 assert.throws(()=>buildContainerPlan(step,work,budget,isolation,{env:{}}),/approved/);
});
test('required unavailable isolation fails without executing legacy command',async t=>{
 const {work,isolation,env}=setup(t);
 const marker=join(work,'executed');
 const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 Object.assign(process.env,env);
 t.after(()=>{for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 if(probeIsolationCapabilities().containerRequired.available)return t.skip('daemon available; use actual approved image smoke');
 const result=await runIsolatedStep({argv:[process.execPath,'-e','require("fs").writeFileSync("executed","yes")']},work,budget,{isolation});
 assert.equal(result.ok,false);assert.equal(existsSync(marker),false);assert.match(result.failure,/isolation unavailable/i);
});
test('trusted-local cancellation kills ordinary descendant process group',async t=>{
 if(process.platform==='win32')return t.skip('POSIX group test');
 const {work}=setup(t);
 let cancelled=false;
 const marker=join(work,'descendant');
 const script='require("child_process").spawn(process.execPath,["-e",'+JSON.stringify('setTimeout(()=>require("fs").writeFileSync("descendant","escaped"),700)')+'],{stdio:"inherit"});setInterval(()=>{},1000)';
 setTimeout(()=>{cancelled=true;},180);
 const result=await runIsolatedStep({argv:[process.execPath,'-e',script]},work,budget,{isCancelled:()=>cancelled});
 assert.equal(result.ok,false);assert.match(result.failure,/cancelled/);
 await new Promise(r=>setTimeout(r,900));
 assert.equal(existsSync(marker),false,'descendant was terminated before delayed side effect');
});
test('combined output and wall time are bounded; no credential inheritance',async t=>{
 const {work}=setup(t),name='ATC_TEST_PLATFORM_TOKEN';
 process.env[name]='synthetic-test-secret'; t.after(()=>delete process.env[name]);
 const good=await runIsolatedStep({argv:[process.execPath,'-e','console.log(process.env.ATC_TEST_PLATFORM_TOKEN??"not inherited")']},work,budget);
 assert.equal(good.ok,true);assert.match(good.stdout,/not inherited/);assert.ok(!good.stdout.includes('synthetic-test-secret'));
 const loud=await runIsolatedStep({argv:[process.execPath,'-e','process.stdout.write("x".repeat(8000));setInterval(()=>{},1000)'],maxBufferBytes:1024},work,budget);
 assert.equal(loud.ok,false);assert.match(loud.failure,/output/);
 const slow=await runIsolatedStep({argv:[process.execPath,'-e','setInterval(()=>{},1000)'],timeoutMs:30},work,budget);
 assert.equal(slow.ok,false);assert.match(slow.failure,/timeout/);
});
test('bare node uses current trusted runtime, not inherited PATH',async t=>{
 const {work}=setup(t);
 const expected=process.execPath;
 const result=await runIsolatedStep({argv:['node','-e','console.log(process.execPath)']},work,budget);
 assert.equal(result.ok,true);assert.equal(result.stdout.trim(),expected);
});
test('container approval binds exact source tree and rejects symlinks',t=>{
 const {src,work,isolation,env}=setup(t),step={argv:['node','app.js']};
 writeFileSync(join(src,'app.js'),'// changed');
 assert.throws(()=>buildContainerPlan(step,work,budget,isolation,{env}),/digest changed/);
 if(process.platform!=='win32'){
  symlinkSync('/nonexistent-external-path',join(src,'outside'));
  assert.throws(()=>digestIsolationSource(src),/symlinks/);
 }
});
