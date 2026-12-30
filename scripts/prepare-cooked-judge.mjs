// Compatible v1 Cooked installation inventory, with portable reviewed npm lookup
// and no npm bin-link symlinks. This operator CLI is never invoked via HTTP.
import {cpSync,existsSync,lstatSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {isAbsolute,dirname,join,relative,resolve,sep} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cookedSourcePaths,verifyCookedSource,verifyPreparedRoot} from './cooked-integrity.mjs';
import {inventoryTree,executionScripts,verifyCookedInstallation} from './cooked-installation.mjs';
const [sourceArg,outputArg,explicitNpm]=process.argv.slice(2);
if(!sourceArg||!outputArg||process.argv.length>5)throw Error('Usage: node scripts/prepare-cooked-judge.mjs PINNED_COOKED_SOURCE NEW_PREPARED_DIRECTORY [ABSOLUTE_PINNED_NPM_CLI]');
if(process.version!=='v24.21.0')throw Error('Use the reviewed Node v24.21.0 runtime for both preparation and live Cooked.');
const source=resolve(sourceArg),out=resolve(outputArg);if(existsSync(out))throw Error('Refusing to replace an existing prepared directory; supply a fresh path.');
const rel=relative(source,out);if(!rel||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel)))throw Error('Prepared output cannot be inside source.');
const sourceDigest=verifyCookedSource(source),bin=dirname(process.execPath);
if(explicitNpm&&!isAbsolute(explicitNpm))throw Error('Optional reviewed npm CLI must have an absolute path');
const candidates=explicitNpm?[explicitNpm]:[join(bin,'node_modules/npm/bin/npm-cli.js'),resolve(bin,'../lib/node_modules/npm/bin/npm-cli.js')];
const npm=candidates.find(c=>{try{return lstatSync(c).isFile()&&JSON.parse(readFileSync(resolve(dirname(c),'../package.json'),'utf8')).version==='11.19.0';}catch{return false;}});
if(!npm)throw Error('npm 11.19.0 is required; provide its reviewed absolute npm/bin/npm-cli.js path.');
const version=spawnSync(process.execPath,[npm,'--version'],{encoding:'utf8',timeout:10000});
if(version.status!==0||version.stdout.trim()!=='11.19.0')throw Error('Pinned npm version check failed.');
mkdirSync(out,{recursive:true,mode:0o700});
for(const name of cookedSourcePaths()){const dest=join(out,name);mkdirSync(dirname(dest),{recursive:true});cpSync(join(source,name),dest);}
if(verifyCookedSource(out)!==sourceDigest)throw Error('Copied source differs');
const args=['ci','--ignore-scripts','--no-bin-links','--no-audit','--no-fund'];
const installed=spawnSync(process.execPath,[npm,...args],{cwd:out,stdio:'inherit',env:{...process.env,npm_config_ignore_scripts:'true',npm_config_bin_links:'false'}});
if(installed.status!==0||installed.error)throw Error('Locked dependency preparation failed. No receipt issued; keep the log and choose a new empty path on retry.');
const files=inventoryTree(out),recipeSha256=createHash('sha256').update(readFileSync(new URL('./prepare-cooked-judge.mjs',import.meta.url))).digest('hex');
writeFileSync(join(out,'.cooked-installation.json'),JSON.stringify({version:1,node:process.version,sourceDigest,install:'npm '+args.join(' '),recipeSha256,scripts:executionScripts(),files},null,2)+'\n',{flag:'wx'});
verifyPreparedRoot(out);const dependencyDigest=verifyCookedInstallation(out,sourceDigest);
console.log(JSON.stringify({status:'prepared',node:process.version,npm:'11.19.0',sourceDigest,dependencyDigest,files:Object.keys(files).length,recipeSha256}));
