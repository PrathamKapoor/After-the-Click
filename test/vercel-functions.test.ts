import assert from 'node:assert/strict';
import { copyFileSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));

test('the deployed version entry point can load from its included files alone', async t=>{
  const directory=mkdtempSync(join(tmpdir(),'atc-version-function-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const config=JSON.parse(readFileSync(join(root,'vercel.json'),'utf8'));
  const entry='api/version.ts';
  const included=config.functions[entry]?.includeFiles;
  const files=typeof included==='string'?globSync(included,{cwd:root}):[];
  for(const file of [...files, 'package.json']) {
    const target=join(directory,file);
    mkdirSync(dirname(target),{recursive:true});
    copyFileSync(join(root,file),target);
  }
  const deployedEntry=join(directory,'api/version.js');
  mkdirSync(dirname(deployedEntry),{recursive:true});
  copyFileSync(join(root,entry),deployedEntry);
  const version=(await import(pathToFileURL(deployedEntry).href)).default;
  const response=await version.fetch(new Request('https://aftertheclick.vercel.app/api/version'));
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.version,JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version);
  assert.equal(body.engine,'managed-sqlite');
});
