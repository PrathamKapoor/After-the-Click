import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {createServer as createNetServer} from 'node:net';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {hostname,homedir,tmpdir,userInfo} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {archGuardrail,deviceInfo,isArm64Host,portStatus,resolveNpmCli} from '../scripts/atc-device-info.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const runNode=(args,opts={})=>spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:15000,windowsHide:true,...opts});
const runNodeAsync=(args,opts={})=>new Promise((resolve,reject)=>{
 const child=spawn(process.execPath,args,{cwd:root,stdio:['ignore','pipe','pipe'],windowsHide:true,...opts});
 let stdout='',stderr='';
 const timer=setTimeout(()=>{child.kill('SIGKILL');reject(new Error('timeout'));},15000);
 child.stdout.on('data',c=>{stdout+=c;});
 child.stderr.on('data',c=>{stderr+=c;});
 child.once('error',e=>{clearTimeout(timer);reject(e);});
 child.once('close',status=>{clearTimeout(timer);resolve({status,stdout,stderr});});
});

function stageIsolatedDeviceScript(){
 const dir=mkdtempSync(join(tmpdir(),'atc65 device test '));
 const scriptsDir=join(dir,'scripts');
 mkdirSync(scriptsDir,{recursive:true});
 cpSync(join(root,'scripts/atc-device.mjs'),join(scriptsDir,'atc-device.mjs'));
 cpSync(join(root,'scripts/atc-device-info.mjs'),join(scriptsDir,'atc-device-info.mjs'));
 return dir;
}

test('isArm64Host and archGuardrail detect ARM64 emulation accurately',()=>{
 assert.equal(isArm64Host('arm64'),true);
 assert.equal(isArm64Host('ARM64'),true);
 assert.equal(isArm64Host('aarch64'),true);
 assert.equal(isArm64Host('x86_64'),false);
 assert.equal(isArm64Host('x64'),false);
 assert.equal(isArm64Host(''),false);

 const emulated=archGuardrail({platform:'win32',hostMachine:'arm64',nodeArch:'x64'});
 assert.equal(emulated.emulated,true);
 assert.match(emulated.message,/not native ARM64/i);
 assert.match(emulated.message,/x64 node_modules/i);

 const emulatedAarch64=archGuardrail({platform:'win32',hostMachine:'aarch64',nodeArch:'x64'});
 assert.equal(emulatedAarch64.emulated,true);

 const nativeArm64=archGuardrail({platform:'win32',hostMachine:'arm64',nodeArch:'arm64'});
 assert.equal(nativeArm64.emulated,false);

 const nativeX64=archGuardrail({platform:'win32',hostMachine:'x86_64',nodeArch:'x64'});
 assert.equal(nativeX64.emulated,false);

 const linuxArm=archGuardrail({platform:'linux',hostMachine:'aarch64',nodeArch:'arm64'});
 assert.equal(linuxArm.emulated,false);
});

test('resolveNpmCli prefers npm_execpath, falls back to sibling and Windows lookup, ignores non-npm-cli.js',()=>{
 const execPath=join(tmpdir(),'node folder with spaces','node.exe');
 const envCli=join(tmpdir(),'env-npm','bin','npm-cli.js');
 const siblingCli=join(tmpdir(),'node folder with spaces','node_modules','npm','bin','npm-cli.js');
 const lookupCmd=join(tmpdir(),'nvm-npm','npm.cmd');
 const lookupCli=join(tmpdir(),'nvm-npm','node_modules','npm','bin','npm-cli.js');
 const badEnv=join(tmpdir(),'env-npm','bin','npm.cmd');

 assert.equal(
  resolveNpmCli({execPath,env:{npm_execpath:envCli},platform:'win32',exists:p=>p===envCli,lookupWinNpm:()=>[]}),
  envCli
 );
 assert.equal(
  resolveNpmCli({execPath,env:{npm_execpath:badEnv},platform:'win32',exists:p=>p===badEnv||p===siblingCli,lookupWinNpm:()=>[]}),
  siblingCli
 );
 assert.equal(
  resolveNpmCli({execPath,env:{},platform:'win32',exists:p=>p===lookupCli,lookupWinNpm:()=>[lookupCmd]}),
  lookupCli
 );
 assert.equal(
  resolveNpmCli({execPath,env:{},platform:'win32',exists:()=>false,lookupWinNpm:()=>[lookupCmd]}),
  null
 );
});

test('deviceInfo reports real npm version and redacted fields on this host',async()=>{
 const info=await deviceInfo(root,0);
 assert.equal(info.hostOS,process.platform);
 assert.equal(info.nodeArch,process.arch);
 assert.equal(info.nodeVersion,process.version);
 assert.equal(info.recommendedTestWorkers,1);
 assert.equal(info.npm.detected,true);
 assert.match(String(info.npm.version),/^\d+\.\d+\.\d+/);
 const serialized=JSON.stringify(info);
 assert.doesNotMatch(serialized,new RegExp(hostname().replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'));
});

test('portStatus detects available port, occupied IPv4 with EADDRINUSE, and occupied IPv6 loopback',async()=>{
 const freeServer=createNetServer();
 await new Promise(resolve=>freeServer.listen(0,'127.0.0.1',resolve));
 const port=freeServer.address().port;
 const occupied=await portStatus(port);
 assert.equal(occupied.state,'occupied');
 assert.equal(occupied.code,'EADDRINUSE');
 await new Promise(resolve=>freeServer.close(resolve));

 const available=await portStatus(port);
 assert.equal(available.state,'available-at-check');
 assert.equal(available.ipv6Loopback,undefined);

 const v6Server=createNetServer();
 let v6Bound=false;
 try{
  await new Promise((resolve,reject)=>{
   v6Server.once('error',reject);
   v6Server.listen(0,'::1',()=>{v6Bound=true;resolve();});
  });
 }catch(e){
  assert.ok(['EAFNOSUPPORT','EADDRNOTAVAIL','EINVAL'].includes(e.code),'unexpected IPv6 bind error: '+e.code);
 }
 if(v6Bound){
  try{
   const v6Port=v6Server.address().port;
   const status=await portStatus(v6Port);
   assert.equal(status.ipv6Loopback,'occupied');
  }finally{
   await new Promise(resolve=>v6Server.close(resolve));
  }
 }
});

test('atc-device.mjs handles stale, malformed, and live loopback control files without leaking tokens or deleting stale state',async()=>{
 const tempRoot=stageIsolatedDeviceScript();
 const script=join(tempRoot,'scripts/atc-device.mjs');
 const local=join(tempRoot,'.local');
 const state=join(local,'build64-device-control.json');
 mkdirSync(local,{recursive:true});
 try{
  // Rejects reset without --confirm
  const noConfirm=runNode([script,'reset-synthetic-data'],{cwd:tempRoot});
  assert.equal(noConfirm.status,2);
  assert.match(noConfirm.stderr,/--confirm/);

  // Rejects malformed JSON control file without deleting it
  writeFileSync(state,'{not-json','utf8');
  const badJson=runNode([script,'stop'],{cwd:tempRoot});
  assert.equal(badJson.status,2);
  assert.match(badJson.stderr,/Invalid local control file/);
  assert.equal(existsSync(state),true);

  // Rejects unreachable stale control file with actionable message and keeps file
  const closed=createNetServer();
  await new Promise(resolve=>closed.listen(0,'127.0.0.1',resolve));
  const deadPort=closed.address().port;
  await new Promise(resolve=>closed.close(resolve));
  const staleToken=randomBytes(32).toString('hex');
  writeFileSync(state,JSON.stringify({version:1,port:deadPort,token:staleToken}),'utf8');
  const staleStop=runNode([script,'stop'],{cwd:tempRoot});
  assert.equal(staleStop.status,2);
  assert.match(staleStop.stderr,/unreachable/i);
  assert.match(staleStop.stderr,/stale control file/i);
  assert.doesNotMatch(staleStop.stdout+staleStop.stderr,new RegExp(staleToken));
  assert.equal(existsSync(state),true);

  // Live mock control server: verifies Bearer header, POST /stop, POST /reset, Connection: close, no token leak
  const token=randomBytes(32).toString('hex');
  const seen=[];
  const ctl=createServer((req,res)=>{
   seen.push({method:req.method,url:req.url,authMatch:req.headers.authorization==='Bearer '+token});
   res.writeHead(req.headers.authorization==='Bearer '+token?202:403,{'Connection':'close'});
   res.end();
  });
  await new Promise(resolve=>ctl.listen(0,'127.0.0.1',resolve));
  try{
   writeFileSync(state,JSON.stringify({version:1,port:ctl.address().port,token}),'utf8');
   const resetRes=await runNodeAsync([script,'reset-synthetic-data','--confirm'],{cwd:tempRoot});
   assert.equal(resetRes.status,0,resetRes.stderr);
   assert.match(resetRes.stdout,/fresh in-memory synthetic session/i);
   assert.doesNotMatch(resetRes.stdout+resetRes.stderr,new RegExp(token));

   const stopRes=await runNodeAsync([script,'stop'],{cwd:tempRoot});
   assert.equal(stopRes.status,0,stopRes.stderr);
   assert.match(stopRes.stdout,/Stop requested/i);
   assert.doesNotMatch(stopRes.stdout+stopRes.stderr,new RegExp(token));

   assert.deepEqual(seen,[
    {method:'POST',url:'/reset',authMatch:true},
    {method:'POST',url:'/stop',authMatch:true}
   ]);

   // Wrong token refused by server -> exit 2
   writeFileSync(state,JSON.stringify({version:1,port:ctl.address().port,token:'a'.repeat(64)}),'utf8');
   const refused=await runNodeAsync([script,'stop'],{cwd:tempRoot});
   assert.equal(refused.status,2);
   assert.match(refused.stderr,/refused/i);
  }finally{
   ctl.closeAllConnections?.();
   await new Promise(resolve=>ctl.close(resolve));
  }
 }finally{
  rmSync(tempRoot,{recursive:true,force:true});
 }
});

test('verify-device-portability.mjs supports default output and redacted non-overwriting --receipt mode',()=>{
 const base=runNode(['scripts/verify-device-portability.mjs']);
 assert.equal(base.status,0,base.stderr);
 const inv=JSON.parse(base.stdout);
 assert.equal(inv.version,1);
 assert.deepEqual(inv.issues,[]);
 assert.deepEqual(inv.warnings,[]);
 assert.ok(inv.files>0);
 assert.ok(inv.shellScripts>=1);

 // Invalid args refused
 assert.equal(runNode(['scripts/verify-device-portability.mjs','--receipt']).status,2);
 assert.equal(runNode(['scripts/verify-device-portability.mjs','--receipt','-bad']).status,2);
 assert.equal(runNode(['scripts/verify-device-portability.mjs','--unknown']).status,2);

 const dir=mkdtempSync(join(tmpdir(),'atc65 receipt '));
 const receiptFile=join(dir,'device-receipt.json');
 try{
  const recRun=runNode(['scripts/verify-device-portability.mjs','--receipt',receiptFile]);
  assert.equal(recRun.status,0,recRun.stderr);
  const summary=JSON.parse(recRun.stdout);
  assert.equal(summary.receiptWritten,true);
  assert.match(summary.receiptSha256,/^[a-f0-9]{64}$/);

  const raw=readFileSync(receiptFile,'utf8');
  assert.equal(createHash('sha256').update(raw).digest('hex'),summary.receiptSha256);

  const receipt=JSON.parse(raw);
  assert.equal(receipt.schemaVersion,1);
  assert.equal(receipt.kind,'atc-device-portability-receipt');
  assert.equal(receipt.redacted,true);
  assert.equal(receipt.nativeExecutionVerified,false);
  assert.match(receipt.gitHead,/^[a-f0-9]{40,64}$/);
  assert.equal(typeof receipt.gitClean,'boolean');
  assert.equal(receipt.device.nodeArch,process.arch);
  assert.deepEqual(receipt.inventory.issues,[]);

  // Verify no local host/user/path leakage
  const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  assert.doesNotMatch(raw,new RegExp(esc(hostname()),'i'));
  assert.doesNotMatch(raw,new RegExp(esc(homedir()),'i'));
  assert.doesNotMatch(raw,new RegExp(esc(root.slice(0,-1)),'i'));
  const user=userInfo().username;
  if(user.length>=3)assert.doesNotMatch(raw,new RegExp(esc(user),'i'));

  // Refuses to overwrite existing receipt
  const overwrite=runNode(['scripts/verify-device-portability.mjs','--receipt',receiptFile]);
  assert.equal(overwrite.status,2);
 }finally{
  rmSync(dir,{recursive:true,force:true});
 }
});

test('atc-device.ps1 wrapper forwards diagnose and propagates exit code under pwsh',()=>{
 if(process.platform!=='win32')return;
 const r=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',join(root,'scripts/atc-device.ps1'),'diagnose'],{cwd:root,encoding:'utf8',timeout:15000,windowsHide:true});
 assert.equal(r.status,0,r.stderr);
 const doc=JSON.parse(r.stdout);
 assert.equal(doc.schemaVersion,1);
 assert.equal(doc.device.nodeArch,process.arch);
 assert.equal(doc.device.npm.detected,true);
 assert.match(String(doc.device.npm.version),/^\d+\.\d+\.\d+/);
});
