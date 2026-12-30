// Trusted-local gate wrapper. The consumer declaration is DATA, not approval.
// It may block the run, but it cannot widen the separately trusted policy.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const installation=fileURLToPath(new URL('../',import.meta.url));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonical=value=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const boundedName=v=>typeof v==='string'&&/^[A-Za-z0-9_.\/-]{1,200}$/.test(v)&&!v.startsWith('/')&&!v.split('/').some(s=>s==='.'||s==='..'||s==='');
try{
 const args=process.argv.slice(2), opts={};let withhold=false;
 while(args.length){const k=args.shift();if(k==='--withhold-candidate'&&!withhold){withhold=true;continue;}if(!['--repo','--base','--head','--policy','--trusted-policy-root','--out'].includes(k)||k in opts||!args.length)throw Error('Expected --repo REPO --base SHA --head SHA --policy TRUSTED_JSON --out NEW_DIR [--trusted-policy-root TRUSTED] [--withhold-candidate]');opts[k]=args.shift();}
 for(const k of ['--repo','--base','--head','--policy','--out'])if(!opts[k])throw Error('Missing '+k);
 const repo=realpathSync(opts['--repo']),root=realpathSync(opts['--trusted-policy-root']??installation),out=resolve(opts['--out']);
 const file=realpathSync(resolve(root,opts['--policy'])),rel=relative(root,file);
 if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep)||!statSync(file).isFile())throw Error('Policy must be a regular file inside explicitly trusted root');
 if(statSync(file).size>65536)throw Error('Policy too large');const bytes=readFileSync(file);const policy=JSON.parse(bytes),rule=policy.consumerContract;
 if(policy.schemaVersion!==1||rule?.version!==1||!boundedName(rule.path)||!Array.isArray(policy.reviewed?.obligations)||!policy.reviewed.obligations.length||!Array.isArray(rule.prerequisites)||rule.prerequisites.length<1||rule.prerequisites.some(k=>!['node24','sqlite'].includes(k)))throw Error('Expected a reviewed, supported consumerContract version 1 in trusted policy');
 const git=(...a)=>execFileSync('git',['-C',repo,...a],{encoding:'utf8',timeout:20000,maxBuffer:131072,stdio:['ignore','pipe','pipe']});
 const declarations={},reasons=[];let kind='compatible';
 for(const [side,k] of [['base','--base'],['head','--head']]){
  const revision=opts[k];if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)||git('rev-parse','--verify',revision+'^{commit}').trim()!==revision)throw Error('Expected exact existing immutable Git commit');
  try{
    const entry=git('ls-tree',revision,'--',rule.path);
    if(!/^100(?:644|755) blob [a-f0-9]+\t/.test(entry))throw Error('declaration absent or not an ordinary file');
    const source=git('show',revision+':'+rule.path),d=JSON.parse(source);
    declarations[side]={revision,sha256:digest(source),path:rule.path};
    if(!d||d.version!==1||Object.keys(d).some(k=>!['version','obligations','prerequisites','targetPath'].includes(k))||!Array.isArray(d.prerequisites)||!Array.isArray(d.obligations)||d.targetPath!==policy.targetPath||canonical(d.obligations)!==canonical(policy.reviewed.obligations)){
      kind='incompatible';reasons.push(side+': reviewed obligation, target or declaration differs from trusted policy');continue;
    }
    const samePrereqs=canonical([...d.prerequisites].sort())===canonical([...rule.prerequisites].sort());
    if(!samePrereqs){if(kind!=='incompatible')kind='unsupported';reasons.push(side+': execution prerequisites differ from trusted supported runtime');}
  }catch{if(!declarations[side])declarations[side]={revision,sha256:null,path:rule.path};kind='incompatible';reasons.push(side+': declaration cannot be read or parsed at exact revision');}
 }
 if(rule.prerequisites.includes('node24')&&!process.versions.node.startsWith('24.')){if(kind!=='incompatible')kind='unsupported';reasons.push('Local Node 24 prerequisite unavailable');}
 if(rule.prerequisites.includes('sqlite'))try{const {DatabaseSync}=await import('node:sqlite');const d=new DatabaseSync(':memory:');try{d.prepare('select 1').get();}finally{d.close();}}catch{if(kind!=='incompatible')kind='unsupported';reasons.push('Local SQLite prerequisite unavailable');}
 const preflight={version:1,authority:'trusted policy compared to immutable consumer data; no target code loaded by preflight',policyDigest:digest(bytes),declarations,decision:kind,reasons};
 if(kind!=='compatible'){
  mkdirSync(out);writeFileSync(resolve(out,'preflight-result.json'),JSON.stringify({...preflight,targetLaunches:0,verdict:null,exit:11},null,2)+'\n');
  writeFileSync(resolve(out,'summary.md'),'## Verification not executed\n\n'+kind+': '+reasons.join('; ')+'. No target launched, no behavioral verdict.\n');console.log(JSON.stringify(preflight));process.exitCode=11;
 }else{
  const child=spawnSync(process.execPath,[resolve(installation,'scripts/atc-release-gate.mjs'),'--repo',repo,'--base',opts['--base'],'--head',opts['--head'],'--policy',file,'--trusted-policy-root',root,'--out',out,...(withhold?['--withhold-candidate']:[])],{stdio:'inherit',timeout:240000});
  if(child.error)throw child.error;
  // The child creates the output exclusively. Never write to an old directory on rejection.
  if([0,10,11].includes(child.status))writeFileSync(resolve(out,'preflight-result.json'),JSON.stringify(preflight,null,2)+'\n',{flag:'wx'});
  process.exitCode=child.status??4;
 }
}catch(e){console.error(String(e.message));process.exitCode=2;}
