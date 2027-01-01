import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inventoryTree, executionScripts } from './cooked-installation.mjs';
import { verifyCookedSource } from './cooked-integrity.mjs';

if (process.version !== 'v24.21.0') throw new Error('Cooked preparation requires Node v24.21.0');
const source = resolve(process.argv[2] ?? '.local/cooked-clean');
const target = resolve(process.argv[3] ?? '.local/cooked-prepared');
if (existsSync(target)) throw new Error('Preparation target already exists; choose a new empty path');
const digest = verifyCookedSource(source);
const manifest = JSON.parse(readFileSync(new URL('./cooked-source-manifest.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
mkdirSync(target,{recursive:true});
for (const path of Object.keys(manifest)) {
  const dest = join(target,path); mkdirSync(dirname(dest),{recursive:true}); cpSync(join(source,path),dest);
}
verifyCookedSource(target);
const npm = join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
const npmVersion = spawnSync(process.execPath,[npm,'--version'],{encoding:'utf8'});
if (npmVersion.status !== 0 || npmVersion.stdout.trim() !== '11.19.0') throw new Error('Cooked preparation requires npm 11.19.0');
const install = spawnSync(process.execPath,[npm,'ci','--ignore-scripts','--no-audit','--no-fund','--no-bin-links'],{cwd:target,stdio:'inherit',env:{...process.env, npm_config_ignore_scripts:'true', npm_config_bin_links:'false'}});
if (install.error || install.status !== 0) throw new Error('npm ci failed; discard the incomplete preparation directory');
const files = inventoryTree(target);
writeFileSync(join(target,'.cooked-installation.json'),JSON.stringify({version:1,node:process.version,sourceDigest:digest,install:'npm ci --ignore-scripts',scripts:executionScripts(),files},null,2)+'\n');
console.log('Prepared Cooked snapshot and recorded '+Object.keys(files).length+' dependency files at '+target);
