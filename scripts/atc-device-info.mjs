import {totalmem,freemem,machine} from 'node:os';
import {existsSync,readFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {basename,dirname,join} from 'node:path';
import {spawnSync} from 'node:child_process';
export const isArm64Host=host=>/^(?:arm64|aarch64)$/i.test(String(host??''));
export function archGuardrail({platform=process.platform,hostMachine=machine(),nodeArch=process.arch}={}){
 const emulated=platform==='win32'&&isArm64Host(hostMachine)&&nodeArch!=='arm64';
 return {emulated,message:emulated?'Node is not native ARM64; do not reuse x64 node_modules.':'Install dependencies afresh on each device and architecture.'};
}
export function resolveNpmCli({execPath=process.execPath,env=process.env,platform=process.platform,exists=existsSync,lookupWinNpm}={}){
 const near=dirname(execPath);
 const choices=[env.npm_execpath,join(near,'node_modules/npm/bin/npm-cli.js'),join(near,'../lib/node_modules/npm/bin/npm-cli.js')].filter(Boolean);
 const isNpmCli=f=>basename(f).toLowerCase()==='npm-cli.js'&&exists(f);
 const direct=choices.find(isNpmCli);
 if(direct)return direct;
 if(platform==='win32'){
  const found=lookupWinNpm?lookupWinNpm():(()=>{const r=spawnSync('where.exe',['npm.cmd'],{encoding:'utf8',windowsHide:true,timeout:3000});return r.status===0?String(r.stdout).split(/\r?\n/).map(s=>s.trim()).filter(Boolean):[];})();
  for(const candidate of found){const cli=join(dirname(candidate),'node_modules/npm/bin/npm-cli.js');if(isNpmCli(cli))return cli;}
 }
 return null;
}
function probePort(host,port){
 const s=createServer();
 return new Promise(resolve=>{
  s.once('error',e=>resolve({state:e.code==='EADDRINUSE'?'occupied':'unavailable',code:e.code??null}));
  s.listen({host,port,exclusive:true},()=>s.close(()=>resolve({state:'available-at-check',code:null})));
 });
}
export async function portStatus(port){
 const v4=await probePort('127.0.0.1',port);
 const result={port,state:v4.state};
 if(v4.code)result.code=v4.code;
 const v6=await probePort('::1',port);
 if(v6.state==='occupied')result.ipv6Loopback='occupied';
 return result;
}
export async function deviceInfo(root,port=4174){
 const req=createRequire(import.meta.url);let browser={installed:false,executablePresent:false};try{const pw=req('@playwright/test');browser={installed:true,executablePresent:existsSync(pw.chromium.executablePath())};}catch{}
 const get=(program,args)=>{const r=spawnSync(program,args,{encoding:'utf8',windowsHide:true,timeout:10000});return r.status===0?String(r.stdout).trim().split(/\r?\n/)[0].slice(0,100):null;};
 let npm={detected:false,version:null};
 const npmCli=resolveNpmCli();
 if(npmCli){
  let version=null;
  try{const pkg=JSON.parse(readFileSync(join(dirname(npmCli),'..','package.json'),'utf8'));if(typeof pkg?.version==='string'&&/^\d+\.\d+\.\d+/.test(pkg.version))version=pkg.version.slice(0,100);}catch{}
  if(!version)version=get(process.execPath,[npmCli,'--version']);
  npm={detected:true,version};
 }
 else if(process.platform==='win32'){npm={detected:!!get('where.exe',['npm.cmd']),version:null};}
 else{const version=get('npm',['--version']);npm={detected:!!version,version};}
 const host=machine();const guard=archGuardrail({platform:process.platform,hostMachine:host,nodeArch:process.arch});
 return {hostOS:process.platform,hostMachine:host,nodeArch:process.arch,nodeVersion:process.version,npm,physicalMemoryMiB:Math.round(totalmem()/1048576),freeMemoryMiB:Math.round(freemem()/1048576),recommendedTestWorkers:1,browser,frontendInstalled:existsSync(join(root,'judge-web','node_modules')),port:await portStatus(port),emulationNote:guard.message,nativeVerification:'This is a local prerequisite check, not a Windows or browser acceptance run.'};
}
