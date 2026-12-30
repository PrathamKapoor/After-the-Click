// Read-only tracked-name and line-ending qualification, not native Windows testing.
// Optional --receipt <NEW_FILE> writes a redacted JSON receipt for a device (never overwrites).
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deviceInfo} from './atc-device-info.mjs';
const args=process.argv.slice(2);let receiptPath=null;
if(args.length>0){
 if(args.length!==2||args[0]!=='--receipt'||!args[1]||args[1].startsWith('-')){
  console.error('Usage: node scripts/verify-device-portability.mjs [--receipt NEW_FILE]');
  process.exit(2);
 }
 receiptPath=args[1];
}
const root=fileURLToPath(new URL('../',import.meta.url));
const rows=execFileSync('git',['ls-files','--stage','-z'],{cwd:root,encoding:'utf8',maxBuffer:8e6}).split('\0').filter(Boolean),seen=new Set(),issues=[],warnings=[];let max=0,scripts=0;
for(const row of rows){const [prefix,...parts]=row.split('\t'),name=parts.join('\t'),mode=prefix.split(' ')[0],windowsName=name.normalize('NFC').toLowerCase();if(seen.has(windowsName))issues.push('case/normalization collision: '+name);seen.add(windowsName);
 for(const part of name.split('/'))if(/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)|[. ]$|[<>:"|?*\x00-\x1f]/i.test(part))issues.push('Windows component: '+name);
 const l='C:/ATC/After-the-Click/'.length+name.length;max=Math.max(max,l);if(l>=240)warnings.push('long name: '+name);
 if(mode==='120000')warnings.push('symlink requires native support: '+name);
 if(name.endsWith('.sh')){scripts++;const b=readFileSync(join(root,name));if(b.includes(Buffer.from('\r\n')))warnings.push('CRLF shell script: '+name);if(name==='scripts/atc-device.sh'&&mode!=='100755')issues.push('device shell wrapper not executable');}
}
const inventory={version:1,scope:'static tracked-file inventory, not native execution',files:rows.length,shellScripts:scripts,maxIllustrativeWindowsPath:max,rootAssumption:'C:/ATC/After-the-Click',issues,warnings};
if(receiptPath){
 let gitHead=null,gitClean=null;
 try{const h=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();if(/^[a-f0-9]{40,64}$/.test(h))gitHead=h;}catch{}
 try{const s=execFileSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:root,encoding:'utf8'}).trim();gitClean=s.length===0;}catch{}
 const receipt={schemaVersion:1,kind:'atc-device-portability-receipt',generatedAt:new Date().toISOString(),gitHead,gitClean,redacted:true,nativeExecutionVerified:false,scope:'static tracked-file inventory and local prerequisite check, not native acceptance',device:await deviceInfo(root),inventory};
 const bytes=JSON.stringify(receipt,null,2)+'\n';
 try{writeFileSync(receiptPath,bytes,{flag:'wx',encoding:'utf8'});}catch(e){console.error('Could not write new receipt: '+(e.code??e.message));process.exit(2);}
 const receiptSha256=createHash('sha256').update(bytes).digest('hex');
 console.log(JSON.stringify({...inventory,receiptWritten:true,receiptSha256},null,2));
}else{
 console.log(JSON.stringify(inventory,null,2));
}
if(issues.length)process.exitCode=2;
