import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { verifyCookedSource } from './cooked-integrity.mjs';

const revision = '9016008fe72f8beda0ceb06d33056025e92b8fb4';
const [, , input, output, ...extra] = process.argv;
if (!input || !output || extra.length) throw new Error('Usage: node scripts/cooked-materialize.mjs <authorized-local-Cooked-git-repository> <new-source-directory>');
const repo = resolve(input);
const target = resolve(output);
if (existsSync(target)) throw new Error('Choose a new Cooked source directory. The target already exists.');

function git(...args) {
  const result = spawnSync('git',['--no-optional-locks','-C',repo,...args],{maxBuffer:64*1024*1024,windowsHide:true});
  if (result.error || result.status!==0) throw new Error('Cooked Git object read failed. Check Git and the local repository revision.');
  return result.stdout;
}

if (git('rev-parse','--verify',`${revision}^{commit}`).toString().trim() !== revision) {
  throw new Error('The expected Cooked commit is unavailable in the authorized local repository.');
}
const tree = new Map(git('ls-tree','-r','-z',revision).toString().split('\0').filter(Boolean).map(line=>{
  const tab = line.indexOf('\t');
  const [mode,kind,hash] = line.slice(0,tab).split(' ');
  return [line.slice(tab+1),{mode,kind,hash}];
}));
const manifest = JSON.parse(readFileSync(new URL('./cooked-source-manifest.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
const sha = data => createHash('sha256').update(data).digest('hex');
let normalized = 0;
const prepared = Object.entries(manifest).map(([path,expected])=>{
  if (path.split('/').some(part=>!part || part==='.' || part==='..' || /[\\:]/.test(part))) throw new Error('Invalid source inventory path.');
  const blob = tree.get(path);
  if (blob?.kind!=='blob' || !['100644','100755'].includes(blob.mode)) throw new Error(`Expected a regular Cooked file at ${path}.`);
  const bytes = git('cat-file','blob',blob.hash);
  if (sha(bytes)===expected) return [path,bytes];
  const text = bytes.toString('utf8');
  if (Buffer.from(text).equals(bytes)) {
    const lf = text.replaceAll('\r\n','\n');
    for (const candidate of [lf,lf.replaceAll('\n','\r\n')]) {
      const data = Buffer.from(candidate);
      if (sha(data)===expected) {
        normalized++;
        return [path,data];
      }
    }
  }
  throw new Error(`Git bytes and supported line-ending variants differ from the local pin at ${path}.`);
});

mkdirSync(dirname(target),{recursive:true});
mkdirSync(target,{recursive:false});
for (const [path,bytes] of prepared) {
  const file = join(target,path);
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,bytes,{flag:'wx'});
}
console.log(JSON.stringify({revision,pinnedFiles:prepared.length,normalizedLineEndings:normalized,
  inventoryDigest:verifyCookedSource(target),provenance:'local Git object and exact local pin'}));
