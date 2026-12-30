/** Replay archived independent probes; local synthetic inputs only.
 * Original files stay byte-identical; only machine-specific paths are relocated. */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
const root = resolve(import.meta.dirname, '..');
const archive=join(root,'docs/campaign/audit-replay');
const out=resolve(process.argv[2]??join(tmpdir(),'atc-replay-'+randomUUID()));
mkdirSync(out,{recursive:false});
const dir=mkdtempSync(join(tmpdir(),'atc-original-replay-'));
const tests=[];
function run(label,args){
  const result=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});
  const text=(result.stdout??'')+(result.stderr??'');
  writeFileSync(join(out,label+'.log'),text);
  return {exit:result.status,signal:result.signal,text};
}
try {
  const originalNames=['evaluator-original.mjs.txt','collector-original.mjs.txt','no-database-probe.mjs.txt'];
  const hashes=Object.fromEntries(originalNames.map(name=>[name,createHash('sha256').update(readFileSync(join(archive,name))).digest('hex')]));
  const evaluator=join(dir,'evaluator.mjs');
  copyFileSync(join(archive,originalNames[0]),evaluator);
  const hook=join(dir,'hook.mjs');
  writeFileSync(hook,`import {registerHooks} from 'node:module';const source=${JSON.stringify(pathToFileURL(join(root,'src')+'/').href)}, replay=${JSON.stringify(pathToFileURL(dir+'/').href)};registerHooks({resolve(s,c,n){if(s.startsWith('/tmp/atc-arch/src/'))s=new URL(s.slice('/tmp/atc-arch/src/'.length),source).href;else if(c.parentURL?.startsWith(replay)&&s.startsWith('../src/'))s=new URL(s.slice('../src/'.length),source).href;return n(s,c);}});`);
  const e=run('original-evaluator',['--import',pathToFileURL(hook).href,evaluator]);
  const child=join(dir,'no-database-probe.mjs');
  copyFileSync(join(archive,originalNames[2]),child);
  const driver=join(dir,'collector.mjs');
  // Path relocation only: the original driver is archived exactly.
  const driverSource=readFileSync(join(archive,originalNames[1]),'utf8').replaceAll('/tmp/atc-arch-evidence/no-database-probe.mjs',child.replaceAll('\\','/'));
  writeFileSync(driver,driverSource);
  const c=run('original-fabricated-collector',['--import',pathToFileURL(hook).href,driver]);
  // Original security probes predate mandatory bindings and lease IDs. Keep
  // the original test bytes and report protocol setup failures honestly.
  const security=join(dir,'security-original.test.ts');
  const repository=join(dir,'repository-original.test.ts');
  for(const [source,dest] of [['security-original.txt',security],['repository-original.txt',repository]]) {
    copyFileSync(join(root,'test/independent-original',source),dest);tests.push(dest);
  }
  const old=run('original-security-protocol',['--import',pathToFileURL(hook).href,'--test',security,repository]);
  const authorized=run('corrected-authorized-security-regressions',['--test','test/independent-security.test.ts','test/independent-repository.test.ts']);
  const result={hashes,originalEvaluator:{exit:e.exit,passed:e.exit===0},
    originalCollector:{exit:c.exit,unresolved:/verdict:\s*unresolved/i.test(c.text),supported:/verdict:\s*supported/i.test(c.text)},
    originalSecurityProtocol:{exit:old.exit,note:'Old setup lacks required binding and lease ID. Exact unchanged probe result is retained; the authorized equivalent tests exercise the intended invariants.'},
    authorizedSecurityRegressions:{exit:authorized.exit,passed:authorized.exit===0}};
  writeFileSync(join(out,'summary.json'),JSON.stringify(result,null,2)+'\n'); console.log(JSON.stringify(result,null,2));
  if(e.exit!==0||c.exit!==0||!result.originalCollector.unresolved||result.originalCollector.supported||authorized.exit!==0) process.exitCode=1;
} finally {
  for(const file of tests) rmSync(file,{force:true});
  rmSync(dir,{recursive:true,force:true});
}
