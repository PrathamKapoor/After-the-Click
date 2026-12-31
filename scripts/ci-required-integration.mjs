// CI guard: required integration tests must actually execute and must not skip.
// Runs each required test file directly and fails on non-zero exit or any skip,
// so a green exit code from a skipped suite cannot masquerade as coverage.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const required=['test/build52-independent-async.test.mjs','test/build57-58-evidence.test.mjs'];
let failed=false;
for(const file of required){
  const r=spawnSync(process.execPath,[file],{cwd:root,encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});
  const out=r.stdout+r.stderr;
  process.stdout.write('=== '+file+' (exit '+r.status+') ===\n'+out+'\n');
  if(r.status!==0){failed=true;console.error('REQUIRED INTEGRATION TEST FAILED: '+file);continue;}
  if(/# skip/.test(out)){failed=true;console.error('REQUIRED INTEGRATION TEST WAS SKIPPED: '+file);}
}
if(failed){console.error('Required integration guard: one or more required tests did not execute.');process.exit(1);}
console.log('Required integration guard: all required integration tests executed without skip or failure.')
