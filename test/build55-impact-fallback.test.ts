import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeReleaseImpact} from '../src/platform/release-impact.ts';
const before='a'.repeat(40),after='b'.repeat(40);
for(const [caseName,caller] of [
 ['child process',"import {execFileSync} from 'node:child_process'; export const run=()=>execFileSync(process.execPath,['./jobs.mjs']);"],
 ['worker thread',"import {Worker} from 'node:worker_threads'; export const run=()=>new Worker('./jobs.mjs');"],
 ['generic file read',"import {readFileSync as read} from 'node:fs'; export const run=()=>read('./jobs.mjs','utf8');"],
 ['ambiguous extension',"import {run} from './jobs'; export const runJob=()=>run();"],
]){
 test('uncertain '+caseName+' dependency cannot silently omit a reviewed consumer',()=>{
   const fs=[{path:'jobs.mjs',content:'export function run(){return 1;}'},{path:'consumer.mjs',content:caller},...(caseName==='ambiguous extension'?[{path:'jobs.ts',content:'export function run(){return 1;}'}]:[])];
   const obligations=['jobs.mjs','consumer.mjs'].map(path=>({id:path,wording:'Reviewed consequence',operation:'POST /'+path,sourcePaths:[path],reviewedRevision:before}));
   const rep=analyzeReleaseImpact({base:{revision:before,complete:true,files:fs},candidate:{revision:after,complete:true,files:fs.map(f=>f.path==='jobs.mjs'?{...f,content:f.content.replace('1','2')}:f)},obligations});
   assert.equal(rep.selection.effectiveMode,'full');assert.deepEqual(rep.selection.selectedIds.sort(),obligations.map(o=>o.id).sort());assert.equal(rep.selection.omitted.length,0);
 });
}
