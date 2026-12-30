import {totalmem,freemem,machine} from 'node:os';
import {existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
export async function portStatus(port){const s=createServer();return new Promise(resolve=>{s.once('error',e=>resolve({port,state:e.code==='EADDRINUSE'?'occupied':'unavailable'}));s.listen({host:'127.0.0.1',port,exclusive:true},()=>s.close(()=>resolve({port,state:'available-at-check'})));});}
export async function deviceInfo(root,port=4174){
 const req=createRequire(import.meta.url);let browser={installed:false,executablePresent:false};try{const pw=req('@playwright/test');browser={installed:true,executablePresent:existsSync(pw.chromium.executablePath())};}catch{}
 const get=(program,args)=>{const r=spawnSync(program,args,{encoding:'utf8',windowsHide:true,timeout:3000});return r.status===0?String(r.stdout).trim().split(/\r?\n/)[0].slice(0,100):null;};
 const npm=process.platform==='win32'?get('where.exe',['npm.cmd'])?{detected:true,version:null}:{detected:false,version:null}:{detected:!!get('npm',['--version']),version:get('npm',['--version'])};
 const host=machine();return {hostOS:process.platform,hostMachine:host,nodeArch:process.arch,nodeVersion:process.version,npm,physicalMemoryMiB:Math.round(totalmem()/1048576),freeMemoryMiB:Math.round(freemem()/1048576),recommendedTestWorkers:1,browser,frontendInstalled:existsSync(join(root,'judge-web','node_modules')),port:await portStatus(port),emulationNote:process.platform==='win32'&&host==='arm64'&&process.arch!=='arm64'?'Node is not native ARM64; do not reuse x64 node_modules.':'Install dependencies afresh on each device and architecture.',nativeVerification:'This is a local prerequisite check, not a Windows or browser acceptance run.'};
}
