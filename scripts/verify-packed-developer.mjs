// Exercise an installed private tarball in a separate consumer. Local npm pack and
// local tarball install only; --offline refuses registry access. Nothing is published.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const source=fileURLToPath(new URL('../',import.meta.url)),[out,flag]=process.argv.slice(2),log=[];
let temp;
function run(program,args,cwd,allowed=[0]){const start=performance.now(),r=spawnSync(program,args,{cwd,env:process.env,encoding:'utf8',timeout:180000,maxBuffer:8e6,windowsHide:true});log.push({phase:args[0]?.split(/[\\/]/).pop(),exit:r.status,ms:Math.round(performance.now()-start)});if(!allowed.includes(r.status))throw Error('Step '+args[0]+' failed ('+r.status+'): '+(r.error?.message??r.stderr).slice(-500));return r;}
try{
 if(!out||out.startsWith('-')||process.argv.length>4||(flag&&flag!=='--offline'))throw Error('Usage: verify-packed-developer.mjs NEW_REPORT.json [--offline]');
 if(existsSync(out))throw Error('Choose a new report path');
 temp=mkdtempSync(join(tmpdir(),'atc external consumer '));const stage=join(temp,'package'),consumer=join(temp,'consumer');mkdirSync(consumer);
 const base=dirname(process.execPath),npmPath=[process.env.npm_execpath,join(base,'node_modules/npm/bin/npm-cli.js'),join(base,'../lib/node_modules/npm/bin/npm-cli.js')].filter(Boolean).find(x=>x.endsWith('npm-cli.js')&&existsSync(x));
 const npm=(args,dir)=>{if(npmPath)return run(process.execPath,[npmPath,...args],dir);if(process.platform==='win32')throw Error('Install matching Node 24 and npm distribution');return run('npm',args,dir);};
 const opts=flag?[flag]:[];
 run(process.execPath,[join(source,'scripts/pack-developer-cli.mjs'),stage],source);
 const packed=JSON.parse(npm(['pack','--json','--ignore-scripts','--pack-destination',temp,...opts],stage).stdout)[0],archive=join(temp,packed.filename);
 if(packed.files.some(x=>x.path.includes('node_modules/')||x.path.endsWith('.ts')||x.path.startsWith('.git/')))throw Error('Unexpected source, dependency tree or VCS file in package');
 writeFileSync(join(consumer,'package.json'),JSON.stringify({name:'independent-local-consumer',version:'1.0.0',private:true}));
 const started=performance.now();npm(['install','--ignore-scripts','--no-audit','--no-fund',...opts,archive],consumer);
 const pkg=join(consumer,'node_modules','after-the-click-developer-local'),entry=join(pkg,'scripts','atc.mjs');
 const bin=JSON.parse(readFileSync(join(pkg,'package.json'))).bin.atc;if(bin!=='scripts/atc.mjs'||!existsSync(join(consumer,'node_modules','.bin',process.platform==='win32'?'atc.cmd':'atc')))throw Error('Missing installed CLI bin');
 const atc=(args,exit=[0])=>run(process.execPath,[entry,...args],consumer,exit);
 const doctor=JSON.parse(atc(['doctor']).stdout);const demo=JSON.parse(atc(['quickstart','retry demo','--approve-local-synthetic']).stdout);
 const elapsedMs=Math.round(performance.now()-started);
 if(!doctor.sqlite||!demo.quickstartVerified||demo.gateExit!==10)throw Error('Expected real quickstart regression');
 const imported=JSON.parse(atc(['compare',join(pkg,'examples/ci/regression.json'),'--trusted-readback'],[10]).stdout);
 atc(['adaptive','init','state','--fixture','duplicate','--approve-local-synthetic']);
 const first=atc(['resume','state','--json'],[11]);const terminal=JSON.parse(atc(['adaptive','run','state','--json'],[10]).stdout);
 const cached=JSON.parse(atc(['adaptive','status','state','--json'],[10]).stdout);
 if(terminal.currentVerdict!=='contradicted'||cached.currentVerdict!=='contradicted'||!imported.digest)throw Error('Installed control did not preserve the expected finding');
 const result={version:1,scope:'local installed package with reviewed synthetic targets',node:process.version,platform:process.platform,arch:process.arch,offline:!!flag,source:run('git',['rev-parse','HEAD'],source).stdout.trim(),archiveSha256:createHash('sha256').update(readFileSync(archive)).digest('hex'),archiveBytes:packed.size,archiveFiles:packed.entryCount,elapsedInstallDoctorQuickstartMs:elapsedMs,elapsedQuickstartMs:demo.elapsedMs,evaluatorRegression:10,quickstart:demo,adaptiveExits:[0,first.status,10,10],steps:log,hostedRun:false};writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
}catch(e){console.error(e.message);process.exitCode=2;}finally{if(temp)rmSync(temp,{recursive:true,force:true});}
