// Read-only tracked-name and line-ending qualification, not native Windows testing.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const rows=execFileSync('git',['ls-files','--stage','-z'],{cwd:root,encoding:'utf8',maxBuffer:8e6}).split('\0').filter(Boolean),seen=new Set(),issues=[],warnings=[];let max=0,scripts=0;
for(const row of rows){const [prefix,...parts]=row.split('\t'),name=parts.join('\t'),mode=prefix.split(' ')[0],windowsName=name.normalize('NFC').toLowerCase();if(seen.has(windowsName))issues.push('case/normalization collision: '+name);seen.add(windowsName);
 for(const part of name.split('/'))if(/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)|[. ]$|[<>:"|?*\x00-\x1f]/i.test(part))issues.push('Windows component: '+name);
 const l='C:/ATC/After-the-Click/'.length+name.length;max=Math.max(max,l);if(l>=240)warnings.push('long name: '+name);
 if(mode==='120000')warnings.push('symlink requires native support: '+name);
 if(name.endsWith('.sh')){scripts++;const b=readFileSync(new URL('../'+name,import.meta.url));if(b.includes(Buffer.from('\r\n')))warnings.push('CRLF shell script: '+name);if(name==='scripts/atc-device.sh'&&mode!=='100755')issues.push('device shell wrapper not executable');}
}
console.log(JSON.stringify({version:1,scope:'static tracked-file inventory, not native execution',files:rows.length,shellScripts:scripts,maxIllustrativeWindowsPath:max,rootAssumption:'C:/ATC/After-the-Click',issues,warnings},null,2));if(issues.length)process.exitCode=2;
