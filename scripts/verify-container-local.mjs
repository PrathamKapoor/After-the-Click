// Portable benign actual container acceptance. No pulls, production targets,
// credentials, external network probes or fallback to trusted-local.
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {digestIsolationSource,probeIsolationCapabilities,runIsolatedStep} from './runner-isolation.mjs';
const image=process.argv[2];
const caps=probeIsolationCapabilities();
if(process.argv.length!==3||!/^sha256:[a-f0-9]{64}$/.test(image??'')||!caps.containerRequired.available){console.log(JSON.stringify({status:'UNSUPPORTED',reason:!caps.containerRequired.available?caps.containerRequired.reason:'An explicitly reviewed local image ID with Node runtime is required'}));process.exit(2);}
const src=mkdtempSync(join(tmpdir(),'atc-container-source-')),work=mkdtempSync(join(tmpdir(),'atc-runner-')),anchor=mkdtempSync(join(tmpdir(),'atc-container-anchor-'));
const server=createServer((_req,res)=>res.end('host fixture'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
const tokenName='ATC_SYNTHETIC_PLATFORM_TOKEN';process.env[tokenName]='synthetic-only';
const port=server.address().port;
let failed=false;
try{
 writeFileSync(join(src,'input.txt'),'synthetic approved input');
 writeFileSync(join(anchor,'witness'),'synthetic private host witness');
 writeFileSync(join(src,'probe.mjs'),`import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
assert.equal(readFileSync('/target/input.txt','utf8'),'synthetic approved input');
assert.throws(()=>writeFileSync('/target/input.txt','changed'));
assert.throws(()=>readFileSync(${JSON.stringify(join(anchor,'witness'))}));
assert.equal(process.env.${tokenName},undefined);
await assert.rejects(fetch('http://127.0.0.1:${port}',{signal:AbortSignal.timeout(1000)}));
writeFileSync('/output/allowed.txt','allowed scoped write');
console.log('synthetic confinement probes passed');`);
 writeFileSync(join(src,'cancel.mjs'),"import {spawn} from 'node:child_process'; import {writeFileSync} from 'node:fs'; writeFileSync('/output/started-marker','started'); spawn(process.execPath,['-e','setTimeout(()=>require(\"fs\").writeFileSync(\"/output/late-marker\",\"late\"),1000)']); setInterval(()=>{},1000);");
 const isolation={mode:'container-required',image,sourceDir:realpathSync(src),network:'none'};
 process.env.ATC_ALLOWED_ISOLATION_IMAGES=JSON.stringify([image]);
 process.env.ATC_ALLOWED_ISOLATION_TARGETS=JSON.stringify([isolation.sourceDir]);
 process.env.ATC_ALLOWED_ISOLATION_SOURCE_DIGESTS=JSON.stringify({[isolation.sourceDir]:digestIsolationSource(src)});
 const budget={remainingMs:15000,maxBufferBytes:65536};
 const output=await runIsolatedStep({argv:['node',join(src,'probe.mjs')],timeoutMs:10000},work,budget,{isolation});
 assert.equal(output.ok,true,output.failure);assert.equal(output.isolationLabel,'ISOLATED');
 assert.equal(readFileSync(join(work,'allowed.txt'),'utf8'),'allowed scoped write');
 assert.equal(readFileSync(join(src,'input.txt'),'utf8'),'synthetic approved input');
 assert.equal(readFileSync(join(anchor,'witness'),'utf8'),'synthetic private host witness');
 let cancel=false;const watch=setInterval(()=>{if(existsSync(join(work,'started-marker')))cancel=true;},25);
 const cancelled=await runIsolatedStep({argv:['node',join(src,'cancel.mjs')],timeoutMs:10000},work,budget,{isolation,isCancelled:()=>cancel});
 clearInterval(watch);assert.ok(existsSync(join(work,'started-marker')),'container process actually started before cancellation');assert.equal(cancelled.ok,false);assert.match(cancelled.failure,/cancelled/);await new Promise(r=>setTimeout(r,1300));assert.equal(existsSync(join(work,'late-marker')),false);
 console.log(JSON.stringify({status:'PASS',scope:'synthetic local container only; no production or aggregate storage guarantee'}));
}catch(error){failed=true;console.error(JSON.stringify({status:'FAIL',reason:String(error.message??error).slice(0,300)}));}
finally{server.close();for(const p of [src,work,anchor])rmSync(p,{recursive:true,force:true});delete process.env[tokenName];}
process.exitCode=failed?1:0;
