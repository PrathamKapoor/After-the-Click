#!/usr/bin/env node
// Predeclared, synthetic release pairs. Execute only these owner-authored disposable fixtures.
// The reference observes the result of every public action; the selector only sees immutable Git snapshots and reviews.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {compareGitRevisions} from '../src/platform/release-impact.ts';
const out=process.argv[2];if(!out||existsSync(out))throw Error('Usage: node scripts/selection-oracle61.mjs NEW_DIR');mkdirSync(out,{recursive:true});
const tmp=mkdtempSync(join(tmpdir(),'atc61-select-')),git=(...a)=>execFileSync('git',['-C',tmp,...a],{encoding:'utf8',timeout:10000}).trim();
const ids=['order','return'],baseFiles={
 'route-order.mjs':"import {claim} from './order-helper.mjs'; export function apply(db,k){claim(db,k);}",
 'route-return.mjs':"import {once} from './shared.mjs'; export function apply(db,k){once(db,k);}",
 'order-helper.mjs':"import {once} from './shared.mjs'; export const claim=(db,k)=>once(db,k);",
 'shared.mjs':"export function once(db,k){if(!db.prepare('select count(*) AS n from effects where k=?').get(k).n)db.prepare('insert into effects values(?)').run(k);}",
 'policy.json':'{"copies":1}','schema.sql':'create table effects(k text);','worker.mjs':"export const before=()=>{};",
 'README.md':'Offline demonstration\n'};
const duplicate="export function once(db,k){db.prepare('insert into effects values(?)').run(k);}";
const double="db.prepare('insert into effects values(?)').run(k);";
const actions=[
 {id:'direct-import',writes:{'order-helper.mjs':"export const claim=(db,k)=>{"+double+"};"},affected:['order']},
 {id:'renamed-import',remove:['order-helper.mjs'],writes:{'handler.mjs':"export const claim=(db,k)=>{"+double+"};",'route-order.mjs':baseFiles['route-order.mjs'].replace('order-helper','handler')},affected:['order']},
 {id:'deleted-route',remove:['route-return.mjs'],writes:{},affected:['return']},
 {id:'runtime-config',writes:{'policy.json':'{"copies":2}'},affected:['order','return']},
 {id:'migration',writes:{'schema.sql':"create table effects(k text);create trigger twice after insert on effects begin insert into effects values (NEW.k); end;"},affected:['order','return']},
 {id:'worker-change',writes:{'worker.mjs':"export const before=(db,k)=>{"+double+"};"},affected:['order','return']},
 {id:'shared-helper',writes:{'shared.mjs':duplicate},affected:['order','return']},
 {id:'unclassified-runtime',writes:{'flags.dat':'two\n'},affected:['order','return']},
 {id:'documentation-only',writes:{'README.md':'Offline docs clarified.\n'},affected:[]}
];
const fixtureRunner=`import {DatabaseSync} from 'node:sqlite';import {readFileSync,existsSync} from 'node:fs';import {before} from './worker.mjs';
const id=process.argv[2],db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
const route=new URL('./route-'+id+'.mjs',import.meta.url);if(!existsSync(route)){console.log(JSON.stringify({available:false,count:null}));process.exit(0);}
const {apply}=await import(route.href),p=JSON.parse(readFileSync(new URL('./policy.json',import.meta.url))),flags=existsSync(new URL('./flags.dat',import.meta.url));
for(let i=0;i<2;i++){before(db,'same');apply(db,'same');}
if(flags||p.copies===2)db.prepare('insert into effects values(?)').run('same');
console.log(JSON.stringify({available:true,count:db.prepare('select count(*) as n from effects where k=?').get('same').n}));`;
baseFiles['app.mjs']=fixtureRunner;
const cleanRev=()=>git('rev-parse','HEAD');
const reviewed=rev=>ids.map(id=>({id,wording:'Retry creates at most one '+id+' consequence.',operation:'POST /'+id,sourcePaths:['route-'+id+'.mjs'],reviewedRevision:rev}));
function exercise(rev,obligations){
 const dir=mkdtempSync(join(tmpdir(),'atc61-rev-')),start=performance.now(),out={};
 try{
  for(const name of git('ls-tree','--name-only',rev).split('\n'))writeFileSync(join(dir,name),execFileSync('git',['-C',tmp,'show',rev+':'+name]));
  for(const id of obligations){
   const proc=spawnSync(process.execPath,[join(dir,'app.mjs'),id],{encoding:'utf8',timeout:6000});if(proc.status!==0)throw Error(proc.stderr);
   out[id]=JSON.parse(proc.stdout);
  }
  return {elapsedMs:performance.now()-start,results:out};
 }finally{rmSync(dir,{recursive:true,force:true});}
}
try{
 git('init','-q');git('config','user.name','PrathamKapoor');git('config','user.email','77502608+PrathamKapoor@users.noreply.github.com');
 for(const [f,s] of Object.entries(baseFiles))writeFileSync(join(tmp,f),s);
 git('add','.');git('commit','-qm','Synthetic selector reference');const base=cleanRev(),ref=exercise(base,ids),runs=[];
 for(const op of actions){
  git('switch','-qc','exercise/'+op.id,base);
  for(const f of op.remove??[])rmSync(join(tmp,f));for(const [f,s] of Object.entries(op.writes))writeFileSync(join(tmp,f),s);
  git('add','-A');git('commit','-qm','Synthetic selector pair '+op.id);const candidate=cleanRev(),analysisStart=performance.now(),impact=compareGitRevisions(tmp,base,candidate,reviewed(base)),analyzeMs=performance.now()-analysisStart;
  const full=exercise(candidate,ids),selected=exercise(candidate,impact.selection.selectedIds);
  const changed=ids.filter(id=>JSON.stringify(full.results[id])!==JSON.stringify(ref.results[id]));
  const relevant=[...new Set([...op.affected,...changed])],omissions=relevant.filter(id=>!impact.selection.selectedIds.includes(id));
  runs.push({id:op.id,base,candidate,analyzeMs,selectedIds:impact.selection.selectedIds,relevant,omissions,changed,full,selected,selection:impact.selection});
 }
 git('bundle','create',resolve(out,'selection-pairs.bundle'),'--all');
 writeFileSync(join(out,'selection.json'),JSON.stringify({schema:1,scope:'Actual synthetic immutable Git pairs on one two-action fixture, all full vs recommendation-only runs; omissions are not passes.',baseline:ref,results:runs},null,2));
 console.log(JSON.stringify(runs.map(r=>({id:r.id,selected:r.selectedIds,omitted:r.omissions,changed:r.changed}))));if(runs.some(r=>r.omissions.length))process.exitCode=1;
}finally{rmSync(tmp,{recursive:true,force:true});}
