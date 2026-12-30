// Build 42 runtime boundary. Only an operator-allowlisted immutable local image
// and dedicated source root may use container mode. No automatic image pull,
// host networking, credential forwarding or implicit downgrade.
import {spawn,spawnSync} from 'node:child_process';
import {existsSync,realpathSync,statSync,lstatSync,readdirSync,readFileSync,mkdtempSync,cpSync,rmSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {isAbsolute,sep,join} from 'node:path';
import {tmpdir} from 'node:os';

const LOCAL_DOCKER = ['/usr/bin/docker','/usr/local/bin/docker'].find(existsSync);
const DOCKER_HOST = 'unix:///var/run/docker.sock';
const fixedEnv = () => ({
  PATH: process.platform==='win32' ? (process.env.PATH??'') : '/usr/local/bin:/usr/bin:/bin',
  ...(process.platform==='win32' && process.env.SystemRoot ? {SystemRoot:process.env.SystemRoot} : {}),
  ...(process.platform==='win32' && process.env.TEMP ? {TEMP:process.env.TEMP,TMP:process.env.TEMP} : {})
});
function docker(args,cwd) {
  return spawnSync(LOCAL_DOCKER,['--host',DOCKER_HOST,...args],{env:fixedEnv(),cwd,encoding:'utf8',timeout:5000,maxBuffer:64*1024});
}
export function probeIsolationCapabilities() {
  let containerReason='Docker CLI missing';
  let containerAvailable=false;
  if(process.platform!=='linux') containerReason='Linux Docker boundary required';
  else if(LOCAL_DOCKER) {
    const p=docker(['info','--format','{{.OSType}}']);
    if(p.status===0 && p.stdout.trim()==='linux') {containerAvailable=true;containerReason='local Linux daemon reachable; per-image execution still must be checked';}
    else containerReason='local Linux Docker daemon unavailable';
  }
  return {
    version:'runner-isolation-v1',
    containerRequired:{available:containerAvailable,reason:containerReason,network:'none',filesystem:'approved source read-only, disposable scratch writable',resourceLimits:'Docker PID/memory/CPU/per-file limits; aggregate scratch storage is not quota-enforced; runtime unverified until launch'},
    trustedLocal:{available:true,isolated:false,reason:'Only explicitly trusted local commands; host filesystem/network reachable',processTree:process.platform==='win32'?'taskkill best effort':'POSIX process group; detached sessions can escape',resourceLimits:'wall timeout and combined output limit only'}
  };
}
function listEnv(name,env) {
  if(!env[name])return [];
  const x=JSON.parse(env[name]);
  if(!Array.isArray(x)||x.some(v=>typeof v!=='string')) throw new Error('Invalid '+name);
  return x;
}
function directory(path) {
  if(typeof path!=='string'||!isAbsolute(path))throw new Error('Expected absolute dedicated directory');
  const value=realpathSync(path);
  if(!statSync(value).isDirectory()||value.includes(',')||value===sep)throw new Error('Invalid dedicated directory');
  return value;
}
// Explicitly reviewed dedicated source roots only; bounded complete tree
// digest includes every file, rejects symlinks/special nodes and never scans
// neighboring roots. Empty directories are included.
export function digestIsolationSource(root){
  root=directory(root);
  const hash=createHash('sha256');let entries=0,bytes=0;
  const visit=(path,relative)=>{
    if(++entries>10000)throw new Error('Isolation source entry budget exceeded');
    const st=lstatSync(path);
    if(st.isSymbolicLink())throw new Error('Isolation source symlinks are not allowed');
    if(st.isDirectory()){
      hash.update(JSON.stringify(['directory',relative])+'\n');
      for(const name of readdirSync(path).sort())visit(join(path,name),relative?relative+'/'+name:name);
    }else if(st.isFile()){
      bytes+=st.size;if(bytes>128*1024*1024)throw new Error('Isolation source byte budget exceeded');
      const content=readFileSync(path);if(content.length!==st.size)throw new Error('Isolation source changed while hashing');
      hash.update(JSON.stringify(['file',relative,st.mode&0o111,content.length])+'\n');hash.update(content);
    }else throw new Error('Isolation source special files are not allowed');
  };
  visit(root,'');return hash.digest('hex');
}
export function buildContainerPlan(step,workDir,budget,isolation,{env=process.env,containerName='atc-'+randomUUID()}={}) {
  if(!isolation||isolation.mode!=='container-required'||isolation.network!=='none')throw new Error('Container mode requires explicit no-network policy');
  if(typeof isolation.image!=='string'||!/^sha256:[a-f0-9]{64}$/.test(isolation.image))throw new Error('Immutable local image ID required');
  if(!listEnv('ATC_ALLOWED_ISOLATION_IMAGES',env).includes(isolation.image))throw new Error('Image not operator-approved');
  const src=directory(isolation.sourceDir);
  if(!listEnv('ATC_ALLOWED_ISOLATION_TARGETS',env).map(directory).includes(src))throw new Error('Target root not operator-approved');
  const reviewed=JSON.parse(env.ATC_ALLOWED_ISOLATION_SOURCE_DIGESTS??'{}');
  const expected=Object.hasOwn(reviewed,src)?reviewed[src]:null;
  if(typeof expected!=='string'||! /^[a-f0-9]{64}$/.test(expected))throw new Error('Exact source tree digest not operator-approved');
  if(digestIsolationSource(src)!==expected)throw new Error('Reviewed source tree digest changed');
  const scratch=directory(workDir);
  if(src===scratch||src.startsWith(scratch+sep)||scratch.startsWith(src+sep))throw new Error('Source and output must be separate');
  if(!scratch.startsWith(realpathSync(tmpdir())+sep)||!scratch.split(sep).at(-1).startsWith('atc-runner-'))throw new Error('Container output must be disposable runner scratch');
  if(!Array.isArray(step.argv)||!step.argv.length||step.argv.some(x=>typeof x!=='string'||x.includes('\0')))throw new Error('Invalid container argv');
  const timeoutMs=Math.min(step.timeoutMs??120000,budget.remainingMs);
  if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw new Error('Invalid execution budget');
  const maxBufferBytes=boundedBuffer(step,budget);
  const uid=process.getuid?.(),gid=process.getgid?.();
  if(process.platform!=='linux')throw new Error('Container isolation unavailable on '+process.platform);
  if(!Number.isInteger(uid)||uid===0||!Number.isInteger(gid))throw new Error('Non-root operator identity required');
  const translate=arg => arg===src?'/target':arg.startsWith(src+sep)?'/target/'+arg.slice(src.length+1):arg===scratch?'/output':arg.startsWith(scratch+sep)?'/output/'+arg.slice(scratch.length+1):arg;
  const command=step.argv.map(translate);
  const args=['--host',DOCKER_HOST,'run','--rm','--pull','never','--name',containerName,'--network','none','--read-only',
    '--cap-drop','ALL','--security-opt','no-new-privileges','--pids-limit','64','--memory','512m','--memory-swap','512m','--cpus','1',
    '--ulimit','nofile=128:128','--ulimit','fsize=67108864:67108864','--init','--user',uid+':'+gid,
    '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=64m','--mount','type=bind,src='+src+',dst=/target,readonly',
    '--mount','type=bind,src='+scratch+',dst=/output','--workdir','/output',
    '--env','PATH=/usr/local/bin:/usr/bin:/bin','--env','ATC_RUNNER=1','--env','ATC_WORK_DIR=/output',
    '--entrypoint',command[0],isolation.image,...command.slice(1)];
  return {containerName,args,timeoutMs,maxBufferBytes,sourceDir:src,outputDir:scratch,sourceDigest:expected};
}
function boundedBuffer(step,budget) {
  const cap=Math.min(step.maxBufferBytes??1024*1024,budget.maxBufferBytes??1024*1024,8*1024*1024);
  if(!Number.isFinite(cap)||cap<=0)throw new Error('Invalid execution output budget');
  return cap;
}
function terminateTree(child) {
  if(!child.pid)return;
  if(process.platform==='win32') {
    spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{env:fixedEnv(),timeout:3000,stdio:'ignore'});
    try{child.kill('SIGKILL');}catch{}
  }else {
    // The detached child is a new process group leader. This covers ordinary
    // descendant processes; trusted-local is not a sandbox against setsid.
    try{process.kill(-child.pid,'SIGKILL');}catch{}
  }
}
function cleanupContainer(name,cwd) {
  const cleanup=docker(['rm','-f',name],cwd);
  if(cleanup.status===0||/No such container/i.test(cleanup.stderr??''))return true;
  return false;
}
export async function runIsolatedStep(step,workDir,budget,{isolation,isCancelled=()=>false}={}) {
  let stagedRoot;
  try {
    const mode=isolation?.mode??'trusted-local';
    if(!['trusted-local','container-required'].includes(mode))throw new Error('Unsupported isolation policy');
    if(mode==='trusted-local'&&isolation&&Object.keys(isolation).some(k=>k!=='mode'))throw new Error('Unexpected trusted-local isolation options');
    if(isCancelled())return {ok:false,failure:'runner cancelled before execution',isolation:mode};
    let exe,args,timeoutMs,maxBufferBytes,containerName;
    if(mode==='container-required'){
      const plan=buildContainerPlan(step,workDir,budget,isolation);
      const caps=probeIsolationCapabilities();
      if(!caps.containerRequired.available)throw new Error('Required isolation unavailable: '+caps.containerRequired.reason);
      const inspected=docker(['image','inspect','--format','{{.Id}}',isolation.image],workDir);
      if(inspected.status!==0||inspected.stdout.trim()!==isolation.image)throw new Error('Approved image missing; no automatic pull performed');
      // Snapshot the approved tree into a new disposable directory. Container
      // never reads the mutable original path; verify exact staged content.
      stagedRoot=mkdtempSync(join(tmpdir(),'atc-isolated-source-'));
      const staged=join(stagedRoot,'source');
      cpSync(plan.sourceDir,staged,{recursive:true,dereference:false,errorOnExist:true});
      if(digestIsolationSource(staged)!==plan.sourceDigest)throw new Error('Staged source digest mismatch');
      ({args,timeoutMs,maxBufferBytes,containerName}=plan);
      args=args.map(arg=>arg==='type=bind,src='+plan.sourceDir+',dst=/target,readonly'?'type=bind,src='+staged+',dst=/target,readonly':arg);
      exe=LOCAL_DOCKER;
    }else{
      if(!Array.isArray(step.argv)||!step.argv.length||step.argv.some(x=>typeof x!=='string'))throw new Error('Invalid local argv');
      [exe,...args]=step.argv; if(exe==='node') exe=process.execPath; timeoutMs=Math.min(step.timeoutMs??120000,budget.remainingMs);maxBufferBytes=boundedBuffer(step,budget);
      if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw new Error('Invalid execution budget');
    }
    const env={...fixedEnv(),ATC_RUNNER:'1',ATC_WORK_DIR:workDir};
    return await new Promise(resolve=>{
      const child=spawn(exe,args,{cwd:workDir,env,stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32',windowsHide:true});
      let bytes=0,stdout=[],stderr=[],reason,settled=false;
      let cancelTimer,timer;
      const stop=r=>{if(!reason)reason=r;terminateTree(child);};
      const append=(target,chunk)=>{
        bytes+=chunk.length;
        if(bytes>maxBufferBytes){stop('combined output exceeded execution budget');return;}
        target.push(chunk);
      };
      child.stdout.on('data',c=>append(stdout,c));child.stderr.on('data',c=>append(stderr,c));
      cancelTimer=setInterval(()=>{if(isCancelled())stop('runner lease lost or cancelled');},100);
      timer=setTimeout(()=>stop('execution wall timeout'),timeoutMs);
      const finish=(code,error)=>{
        if(settled)return;settled=true;clearInterval(cancelTimer);clearTimeout(timer);
        terminateTree(child);
        if(containerName&&!cleanupContainer(containerName,workDir))reason='Container cleanup could not be verified';
        const ok=!reason&&!error&&code===0;
        resolve({ok,failure:ok?undefined:reason??(error?'spawn failed: '+error.message:'step exited with code '+code),stdout:Buffer.concat(stdout).toString('utf8').slice(0,8192),stderr:Buffer.concat(stderr).toString('utf8').slice(0,8192),isolation:mode,isolated:mode==='container-required'&&ok,isolationLabel:mode==='container-required'?(ok?'ISOLATED':'UNSUPPORTED'):'TRUSTED LOCAL'});
      };
      child.once('error',err=>finish(null,err));
      // Exit may occur while descendants hold pipe descriptors. Kill the
      // process group before close to avoid hanging on inherited pipes.
      child.once('exit',()=>terminateTree(child));
      child.once('close',code=>finish(code));
    });
  } catch(error){return {ok:false,failure:String(error.message??error),isolated:false,isolation:isolation?.mode??'trusted-local',isolationLabel:isolation?.mode==='container-required'?'UNSUPPORTED':'TRUSTED LOCAL'};} finally {if(stagedRoot)rmSync(stagedRoot,{recursive:true,force:true});}
}
