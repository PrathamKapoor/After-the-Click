#!/usr/bin/env node
// Foreground, loopback-only supervisor. It never touches persistent workspace or
// hosted data, never signals PIDs from a file, and never connects to a nonlocal host.
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,existsSync,lstatSync,realpathSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {archGuardrail,portStatus,resolveNpmCli} from './atc-device-info.mjs';
const root=realpathSync(fileURLToPath(new URL('../',import.meta.url))),command=process.argv[2],a=process.argv.slice(3);
const local=join(root,'.local'),state=join(local,'build64-device-control.json');
function check(ok,msg){if(!ok)throw Error(msg);}
function localOnly(){if(!existsSync(local))mkdirSync(local,{mode:0o700});check(lstatSync(local).isDirectory()&&realpathSync(local)===local,'Expected a real local control directory');}
function node(args){const r=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'});if(r.status!==0)throw Error('Command failed: '+args[0]+' ('+(r.error?r.error.message:'exit '+r.status)+')');}
function npm(args){const p=resolveNpmCli();
 if(p){node([p,...args]);return;}
 if(process.platform==='win32')throw Error('Node/npm mismatch. Install the official matching Node 24 distribution or run npm.cmd ci directly (see device guide).');
 const r=spawnSync('npm',args,{cwd:root,stdio:'inherit'});if(r.status!==0)throw Error('npm command failed ('+(r.error?r.error.message:'exit '+r.status)+')');}
function privateEnv(port){const result={};for(const key of Object.keys(process.env)){if(['PATH','HOME','USERPROFILE','SYSTEMROOT','WINDIR','TMPDIR','TMP','TEMP','LANG','LC_ALL','PATHEXT'].includes(key.toUpperCase()))result[key]=process.env[key];}
 return {...result,ATC_LOCAL_DEMO:'1',PORT:String(port)};}
async function main(){
 check(process.versions.node.startsWith('24.'),'Install Node 24 for your architecture first');
 if(command==='setup'){const guard=archGuardrail();check(!guard.emulated,guard.message+' Install native ARM64 Node 24 before running setup.');check(a.length===0||a.length===1&&a[0]==='--offline','setup [--offline]');const flags=['ci','--ignore-scripts','--no-audit','--no-fund',...a];for(const d of ['.','judge-web','fixtures/independent-async-documents'])npm(['--prefix',d,...flags]);npm(['--prefix','judge-web','run','build']);return;}
 if(command==='test'){check(!a.length,'test accepts no arguments');node(['--test','--test-concurrency=1','test/build52-portable-config.test.mjs','test/build63-adoption.test.mjs']);return;}
 if(command==='diagnose'){check(!a.length,'diagnose accepts no arguments');node(['scripts/atc.mjs','doctor']);return;}
 localOnly();
 if(command==='start'){
  check(!a.length,'start accepts no arguments');check(existsSync(join(root,'judge-web/dist/index.html')),'Run setup first to build the judge interface');
  check(!existsSync(state),'Already running, or a stale control file exists. See device guide.');const port=4174;const ps=await portStatus(port);check(ps.state==='available-at-check','Port 4174 unavailable'+(ps.code?' ('+ps.code+')':'')+'. Free that port or run the anonymous wrapper manually with PORT=0. No other process was stopped.');if(ps.ipv6Loopback==='occupied')console.error('Warning: IPv6 loopback [::1]:4174 is occupied; open http://127.0.0.1:4174 explicitly rather than localhost.');
  let child,closing=false,resetting=false,registered=false;const token=randomBytes(32).toString('hex');
  const launch=()=>{child=spawn(process.execPath,['scripts/serve-judge.mjs'],{cwd:root,stdio:['ignore','inherit','inherit'],env:privateEnv(port),windowsHide:true});child.once('error',()=>finish());child.once('exit',()=>{if(resetting&&!closing){resetting=false;launch();}else finish();});};
  const ctl=createServer((req,res)=>{if(req.headers.authorization!=='Bearer '+token||req.headers.origin||req.method!=='POST'||!['/stop','/reset'].includes(req.url)){res.writeHead(403,{'Connection':'close'});res.end();return;}
   res.writeHead(202,{'Cache-Control':'no-store','Connection':'close'});res.end();if(req.url==='/stop')closing=true;else if(!closing)resetting=true;child?.kill('SIGTERM');});
  function finish(){closing=true;if(registered){try{if(JSON.parse(readFileSync(state,'utf8')).token===token)unlinkSync(state);}catch{}registered=false;}ctl.close();ctl.closeAllConnections?.();if(child&&child.exitCode===null&&!child.killed)child.kill('SIGTERM');}
  await new Promise((yes,no)=>{ctl.once('error',no);ctl.listen(0,'127.0.0.1',yes);});
  try{writeFileSync(state,JSON.stringify({version:1,port:ctl.address().port,token}),{flag:'wx',mode:0o600});registered=true;launch();}catch(e){ctl.close();ctl.closeAllConnections?.();throw e;}
  process.once('SIGINT',finish);process.once('SIGTERM',finish);return;
 }
 if(command==='stop'||command==='reset-synthetic-data'){
  check(command==='stop'?!a.length:a.length===1&&a[0]==='--confirm','Use stop or reset-synthetic-data --confirm');
  check(existsSync(state)&&lstatSync(state).isFile()&&!lstatSync(state).isSymbolicLink()&&lstatSync(state).size<1024,'No active local device session');
  let rec;try{rec=JSON.parse(readFileSync(state,'utf8'));}catch{throw Error('Invalid local control file; no action taken');}
  check(rec&&rec.version===1&&Number.isInteger(rec.port)&&rec.port>0&&rec.port<65536&&/^[a-f0-9]{64}$/.test(rec.token),'Invalid local control file; no action taken');
  let r;try{r=await fetch('http://127.0.0.1:'+rec.port+(command==='stop'?'/stop':'/reset'),{method:'POST',headers:{authorization:'Bearer '+rec.token},redirect:'error',signal:AbortSignal.timeout(3000)});}catch{throw Error('Local supervisor is unreachable (stale control file?). No process was stopped and the control file was kept. Verify port 4174 is free via diagnose before moving .local/build64-device-control.json to a private backup.');}
  check(r.status===202,'The local supervisor refused this request');console.log(command==='stop'?'Stop requested for the managed local synthetic session.':'Requested a fresh in-memory synthetic session. No files or hosted data were deleted.');return;
 }
 throw Error('Use setup [--offline], start, test, stop, reset-synthetic-data --confirm, or diagnose.');
}
main().catch(e=>{console.error(e.message);process.exitCode=2;});
