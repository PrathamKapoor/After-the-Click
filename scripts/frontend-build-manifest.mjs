// Build-time artifact inventory, emitted after Vite writes actual output.
// Source revision is only a clean Git or Vercel-reported identity, not a signature.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const BUILD_FILE = 'atc-build-manifest.json';
const sha = /^[0-9a-f]{40}$/i;
export function buildSourceIdentity(env=process.env, root=projectRoot) {
  if (env.VERCEL==='1') {
    if (sha.test(env.VERCEL_GIT_COMMIT_SHA??'')) {
      return {sourceRevision:env.VERCEL_GIT_COMMIT_SHA.toLowerCase(),revisionOrigin:'vercel-git'};
    }
    try {
      const idPath = resolve(root, 'src/generated-release-identity.json');
      if (existsSync(idPath)) {
        const raw = JSON.parse(readFileSync(idPath, 'utf8'));
        if (raw && raw.schema === 'atc-release-identity/v1' && raw.externalAttestation === false && sha.test(raw.sourceRevision ?? '') && sha.test(raw.sourceTree ?? '')) {
          return {sourceRevision:raw.sourceRevision.toLowerCase(),sourceTree:raw.sourceTree.toLowerCase(),revisionOrigin:'build-manifest'};
        }
      }
    } catch { /* fall back honestly to unavailable */ }
    return {sourceRevision:null,revisionOrigin:'unavailable'};
  }
  try {
    const execOptions = {cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']};
    if (!execFileSync('git',['status','--porcelain','--untracked-files=normal'],execOptions).trim()) {
      const revision=execFileSync('git',['rev-parse','HEAD'],execOptions).trim();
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
  verifyEntryClosure(readFileSync(resolve(directory,'index.html'),'utf8'),files);
  const value={schema:'atc-frontend-build/v1',...identity,files};
  writeFileSync(resolve(directory,BUILD_FILE),JSON.stringify(value,null,2)+'\n');
  return value;
}

/** The generated HTML entrypoint must resolve to actual manifested local assets.
 * This is a closure check for Vite's emitted entry tags, not a generic HTML
 * parser or proof of every runtime dynamic fetch. A browser smoke is separate. */
export function verifyEntryClosure(html, files, base='http://127.0.0.1/') {
  const origin=new URL(base).origin;
  if(typeof html!=='string'||!files||typeof files!=='object')throw Error('Invalid frontend entrypoint');
  const references=new Set();
  let modules=0;
  for(const match of html.matchAll(/<(script|link)\b([^>]*?)>/gi)) {
    const attrs=new Map();
    for(const value of match[2].matchAll(/([a-z][a-z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi))
      attrs.set(value[1].toLowerCase(),value[2]??value[3]??value[4]);
    const script=match[1].toLowerCase()==='script';
    const rel=(attrs.get('rel')??'').toLowerCase().split(/\s+/);
    if(!script&&!rel.some(v=>['stylesheet','modulepreload','preload','icon'].includes(v))) continue;
    const reference=attrs.get(script?'src':'href');
    if(script&&attrs.get('type')==='module') modules++;
    if(!reference) throw Error('Unmanifested frontend entry tag');
    const target=new URL(reference,base);
    if(target.origin!==origin||target.username||target.password) throw Error('Nonlocal frontend entry asset');
    const key=decodeURIComponent(target.pathname.slice(1));
    if(!Object.hasOwn(files,key))throw Error('Missing frontend entry asset: '+key);
    references.add(key);
  }
  if(modules<1||!references.size)throw Error('Missing module entrypoint');
  return [...references].sort();
}
