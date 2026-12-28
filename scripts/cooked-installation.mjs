import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export function executionScripts() {
  return Object.fromEntries(['cooked-harness.mjs','cooked-clock.cjs','cooked-integrity.mjs','cooked-installation.mjs','cooked-prepare.mjs','cooked-run-worker.mjs'].map(name =>
    [name,createHash('sha256').update(readFileSync(new URL('./'+name,import.meta.url))).digest('hex')]));
}

export function inventoryTree(root, directory = 'node_modules') {
  const result = {};
  function walk(path) {
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
      const file = join(path, entry.name), stat = lstatSync(file);
      if (stat.isSymbolicLink()) throw new Error('Symbolic link in execution inventory: ' + file);
      if (stat.isDirectory()) walk(file);
      else if (stat.isFile()) result[relative(root,file).replaceAll('\\','/')] = createHash('sha256').update(readFileSync(file)).digest('hex');
      else throw new Error('Non-regular execution input: ' + file);
    }
  }
  walk(join(root,directory));
  return result;
}
export function verifyCookedInstallation(root, sourceDigest) {
  const receipt = JSON.parse(readFileSync(join(root,'.cooked-installation.json'),'utf8'));
  if (receipt.version !== 1 || receipt.node !== process.version) throw new Error('Cooked installation receipt or Node version differs');
  if (sourceDigest && receipt.sourceDigest !== sourceDigest) throw new Error('Cooked installation source digest differs');
  if (JSON.stringify(receipt.scripts) !== JSON.stringify(executionScripts())) throw new Error('Cooked execution script inventory differs');
  const actual = inventoryTree(root);
  if (JSON.stringify(actual) !== JSON.stringify(receipt.files)) throw new Error('Cooked installed dependency inventory differs');
  return createHash('sha256').update(JSON.stringify(actual)).digest('hex');
}
