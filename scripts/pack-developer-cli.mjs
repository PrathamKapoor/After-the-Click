#!/usr/bin/env node
// Stages an installable private package from an exact local checkout. No publish.
import {spawnSync} from 'node:child_process';
import {mkdirSync,cpSync,readFileSync,writeFileSync,existsSync,chmodSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),args=process.argv.slice(2);
try{
 if(args.length!==1||args[0].startsWith('-'))throw Error('Usage: pack-developer-cli.mjs NEW_STAGE_DIRECTORY');
 const out=resolve(args[0]);mkdirSync(out);
 const entries=['scripts/atc-cli.ts','scripts/atc-onboard.mjs','scripts/atc-impact.mjs'];
 if(existsSync(join(root,'scripts/atc-adaptive.mjs')))entries.push('scripts/atc-adaptive.mjs');
 const r=spawnSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'--allowJs','--outDir',out,'--rootDir','.','--target','ES2024','--module','NodeNext','--rewriteRelativeImportExtensions','--strict','--skipLibCheck',...entries],{cwd:root,encoding:'utf8',timeout:90000});
 if(r.status!==0)throw Error('Install the locked root dependencies first. '+(r.error?.message??r.stdout+r.stderr).slice(-1500));
 for(const name of ['atc.mjs','atc-quickstart.mjs','atc-report.mjs','atc-gate-views.mjs','atc-release-gate.mjs','atc-consumer-gate.mjs','atc-device-info.mjs'].filter(n=>existsSync(join(root,'scripts',n))))cpSync(join(root,'scripts',name),join(out,'scripts',name));
 cpSync(join(root,'examples/ci'),join(out,'examples/ci'),{recursive:true});
 const dependencies={typescript:JSON.parse(readFileSync(join(root,'node_modules/typescript/package.json'))).version};
 const pkg={name:'after-the-click-developer-local',version:'1.0.0',description:'Private local After the Click CLI. Not published.',private:true,type:'module',bin:{atc:'scripts/atc.mjs'},engines:{node:'24.x'},dependencies};
 writeFileSync(join(out,'package.json'),JSON.stringify(pkg,null,2)+'\n',{flag:'wx'});chmodSync(join(out,'scripts/atc.mjs'),0o755);
 console.log(JSON.stringify({stage:out,package:pkg.name,private:true,entries,dependencies,scope:'local packaging only; no remote package was created'}));
}catch(e){console.error(e.message);process.exitCode=2;}
