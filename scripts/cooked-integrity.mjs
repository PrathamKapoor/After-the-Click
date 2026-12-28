import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';

// This manifest pins the locally supplied snapshot. It does not independently
// authenticate the upstream revision or installed dependencies.
const expected = JSON.parse(readFileSync(new URL('./cooked-source-manifest.json', import.meta.url),'utf8').replace(/^\uFEFF/,''));
export function cookedSourcePaths() { return Object.keys(expected).sort(); }
export function verifyPreparedRoot(root) {
  const allowed = new Set([...cookedSourcePaths().map(p=>p.split('/')[0]), 'node_modules', '.cooked-installation.json']);
  for (const entry of readdirSync(root)) if (!allowed.has(entry)) throw new Error('Unexpected Cooked prepared root input: '+entry);
}
export function verifyCookedSource(root) {
  const paths=[];
  function walk(dir) {
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
      const path=join(dir,entry.name);
      if (lstatSync(path).isSymbolicLink()) throw new Error('Cooked source contains a symbolic link');
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) paths.push(relative(root,path).replaceAll('\\','/'));
      else throw new Error('Cooked source contains a non-regular file');
    }
  }
  for(const dir of ['src','public']) walk(join(root,dir));
  paths.push('package.json','package-lock.json','next.config.ts','tsconfig.json','postcss.config.mjs','.nvmrc');
  paths.sort();
  if (JSON.stringify(paths)!==JSON.stringify(Object.keys(expected).sort())) throw new Error('Cooked source inventory differs from the pinned snapshot');
  for(const path of paths) {
    const file=join(root,path);
    if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) throw new Error('Invalid Cooked input: '+path);
    const actual=createHash('sha256').update(readFileSync(file)).digest('hex');
    if(actual!==expected[path]) throw new Error('Cooked input differs from the pinned snapshot: '+path);
  }
  return createHash('sha256').update(JSON.stringify(expected)).digest('hex');
}
