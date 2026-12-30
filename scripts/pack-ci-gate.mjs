// Produce a portable, dependency-free Node 24 CI/remediation installation.
// Existing portable evaluator compilation remains the source of the CLI.
import {execFileSync} from 'node:child_process';
import {mkdirSync,cpSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
const destination=process.argv[2]&&resolve(process.argv[2]);
if(!destination)throw Error('Usage: node scripts/pack-ci-gate.mjs NEW_INSTALLATION_DIRECTORY');
const stage=execFileSync(process.execPath,['scripts/pack-portable.mjs'],{encoding:'utf8'}).trim();
try{
 mkdirSync(destination);
 cpSync(stage,destination,{recursive:true});
 for(const path of ['scripts/check-release-artifact.mjs','scripts/atc-report.mjs','scripts/atc-gate-views.mjs','scripts/atc-release-gate.mjs','scripts/atc-consumer-gate.mjs','scripts/verify-consumer-matrix.mjs','scripts/atc-remediation.mjs','examples/ci','.github/workflows/release-gate.yml','docs/CI-RELEASE-GATE.md','docs/CI-COMMERCE-REMEDIATION.md']){
   const sub=join(destination,path);
   if(path.startsWith('.github'))mkdirSync(join(destination,'.github/workflows'),{recursive:true});
   if(path.startsWith('docs'))mkdirSync(join(destination,'docs'),{recursive:true});
   if(path.startsWith('examples'))mkdirSync(join(destination,'examples'),{recursive:true});
   cpSync(path,sub,{recursive:true});
 }
 const pkg=JSON.parse(readFileSync(join(destination,'package.json'),'utf8'));pkg.name='after-the-click-ci-local';pkg.bin={atc:'scripts/atc-cli.js'};
 writeFileSync(join(destination,'package.json'),JSON.stringify(pkg,null,2)+'\n');
 console.log(destination);
}finally{rmSync(stage,{recursive:true,force:true});}
