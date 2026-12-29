import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Stage a self-contained local package; nothing is published.
if (process.argv.length!==2) {
  process.stderr.write('Usage: node scripts/pack-portable.mjs\n'); process.exit(2);
}
const stage=mkdtempSync(join(tmpdir(),'atc-cli-package-'));
const tsc=resolve('node_modules/typescript/bin/tsc');
const compiled=spawnSync(process.execPath,[tsc,'--outDir',stage,'--rootDir','.', '--target','ES2024','--module','NodeNext',
  '--rewriteRelativeImportExtensions','--strict','--skipLibCheck','scripts/atc-cli.ts'],{encoding:'utf8'});
if (compiled.status!==0) { process.stderr.write(compiled.stdout+compiled.stderr); process.exit(compiled.status || 1); }
writeFileSync(join(stage,'package.json'),JSON.stringify({name:'after-the-click-cli-local',version:'1.0.0',private:true,
  type:'module',engines:{node:'24.x'},bin:{atc:'scripts/atc-cli.js'}}));
process.stdout.write(stage+'\n');
