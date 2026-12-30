// Build-time artifact inventory, emitted after Vite writes actual output.
// Source revision is only a clean Git or Vercel-reported identity, not a signature.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const BUILD_FILE = 'atc-build-manifest.json';
const sha = /^[0-9a-f]{40}$/i;
export function buildSourceIdentity(env=process.env, root=projectRoot) {
  if (env.VERCEL==='1') return sha.test(env.VERCEL_GIT_COMMIT_SHA??'')
    ? {sourceRevision:env.VERCEL_GIT_COMMIT_SHA.toLowerCase(),revisionOrigin:'vercel-git'}
    : {sourceRevision:null,revisionOrigin:'unavailable'};
  try {
    if (!execFileSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:root,encoding:'utf8'}).trim()) {
      const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
      if(sha.test(revision)) return {sourceRevision:revision.toLowerCase(),revisionOrigin:'local-git'};
    }
  } catch { /* report unavailable */ }
  return {sourceRevision:null,revisionOrigin:'unavailable'};
}
export function outputInventory(directory) {
  const files={};
  function walk(path) {
    for(const entry of readdirSync(path,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      const absolute=resolve(path,entry.name);
      const key=relative(directory,absolute).split(sep).join('/');
      if (entry.isSymbolicLink()) throw Error('Unexpected link in frontend output');
      if (entry.isDirectory()) walk(absolute);
      else if(entry.isFile() && key!==BUILD_FILE) {
        const bytes=readFileSync(absolute);
        files[key]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
      }
    }
  }
  walk(directory);
  return files;
}
export function writeFrontendManifest(directory, identity=buildSourceIdentity()) {
  const files=outputInventory(directory);
  if(!files['index.html']||!Object.keys(files).some(path=>path.endsWith('.js'))) throw Error('Built UI is incomplete');
  const value={schema:'atc-frontend-build/v1',...identity,files};
  writeFileSync(resolve(directory,BUILD_FILE),JSON.stringify(value,null,2)+'\n');
  return value;
}
