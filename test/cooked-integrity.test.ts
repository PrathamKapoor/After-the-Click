import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
// @ts-expect-error JavaScript module has no declaration file.
import { verifyCookedSource, verifyPreparedRoot } from '../scripts/cooked-integrity.mjs';
// @ts-expect-error JavaScript module has no declaration file.
import { inventoryTree, verifyCookedInstallation, executionScripts } from '../scripts/cooked-installation.mjs';

test('Cooked installation inventory detects changed, added and missing dependencies', () => {
  const root=mkdtempSync(join(tmpdir(),'cooked-install-'));
  try {
    const modules=join(root,'node_modules'); mkdirSync(modules);
    writeFileSync(join(modules,'runtime.js'),'original');
    const files=inventoryTree(root);
    writeFileSync(join(root,'.cooked-installation.json'),JSON.stringify({version:1,node:process.version,sourceDigest:'source',scripts:executionScripts(),files}));
    assert.match(verifyCookedInstallation(root,'source'),/^[a-f0-9]{64}$/);
    assert.throws(()=>verifyCookedInstallation(root,'other'),/source digest/);
    writeFileSync(join(modules,'runtime.js'),'changed');
    assert.throws(()=>verifyCookedInstallation(root,'source'),/inventory differs/);
    writeFileSync(join(modules,'runtime.js'),'original');
    writeFileSync(join(modules,'extra.js'),'extra');
    assert.throws(()=>verifyCookedInstallation(root,'source'),/inventory differs/);
    rmSync(join(modules,'extra.js')); rmSync(join(modules,'runtime.js'));
    assert.throws(()=>verifyCookedInstallation(root,'source'),/inventory differs/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test('Cooked integrity rejects changed and added source inputs', t => {
  const source=process.env.COOKED_SOURCE_DIR ?? '.local/cooked-clean';
  try { readFileSync(join(source,'package-lock.json')); } catch { t.skip('Cooked snapshot not installed'); return; }
  const root=mkdtempSync(join(tmpdir(),'cooked-integrity-'));
  try {
    const manifest=JSON.parse(readFileSync('scripts/cooked-source-manifest.json','utf8').replace(/^\uFEFF/,''));
    for(const file of Object.keys(manifest)) { mkdirSync(dirname(join(root,file)),{recursive:true}); cpSync(join(source,file),join(root,file)); }
    assert.match(verifyCookedSource(root),/^[a-f0-9]{64}$/);
    for (const input of ['package.json','package-lock.json','next.config.ts']) {
      writeFileSync(join(root,input),'{}');
      assert.throws(()=>verifyCookedSource(root),/differs/);
      cpSync(join(source,input),join(root,input));
    }
    writeFileSync(join(root,'src','unexpected.ts'),'export {}');
    assert.throws(()=>verifyCookedSource(root),/inventory/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});


test('Cooked prepared root rejects unpinned executable inputs', () => {
  const root=mkdtempSync(join(tmpdir(),'cooked-root-'));
  try {
    verifyPreparedRoot(root);
    writeFileSync(join(root,'middleware.ts'),'throw new Error("unexpected execution")');
    assert.throws(()=>verifyPreparedRoot(root),/Unexpected Cooked prepared root input: middleware.ts/);
    rmSync(join(root,'middleware.ts'));
    writeFileSync(join(root,'proxy.ts'),'throw new Error("unexpected execution")');
    assert.throws(()=>verifyPreparedRoot(root),/Unexpected Cooked prepared root input: proxy.ts/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
