import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { analyseProject } from '../src/source-analysis.ts';

test('audit map-dispatched incoming route reaches both SQLite writes',t=>{
  const root=mkdtempSync(join(tmpdir(),'scanner-audit-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  copyFileSync('fixtures/scanner-audit/reservations.mjs',join(root,'reservations.mjs'));
  const report=analyseProject(root);
  const entry=report.entryPoints.find(e=>e.label==='POST /reserve');
  assert.ok(entry);
  const names=new Map(report.components.map(c=>[c.id,c.label]));
  const paths=report.paths.filter(path=>path.path[0]===entry.id).map(path=>path.path.map(id=>names.get(id)));
  assert.ok(paths.some(path=>path.includes('sql:write:holds')));
  assert.ok(paths.some(path=>path.includes('sql:write:notices')));
});

test('Next App Router resolves exported alias and tsconfig paths without treating clients as routes',t=>{
  const root=mkdtempSync(join(tmpdir(),'scanner-next-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'src/app/api/pickup'),{recursive:true});
  mkdirSync(join(root,'src/lib'),{recursive:true});
  writeFileSync(join(root,'tsconfig.json'),JSON.stringify({compilerOptions:{baseUrl:'.',paths:{'@/*':['./src/*']}}}));
  writeFileSync(join(root,'src/lib/store.ts'),"import { DatabaseSync } from 'node:sqlite'; export function update(db: DatabaseSync) { db.prepare('INSERT INTO orders VALUES (?)').run('x'); }");
  writeFileSync(join(root,'src/app/api/pickup/route.ts'),"import { update } from '@/lib/store'; function handle(){ return update(); } export {handle as GET, handle as POST}; const cache=new Map(); cache.get('/fake', ()=>{}); const client={post(path,body){}}; client.post('/not-route',{});");
  const report=analyseProject(root);
  assert.deepEqual(report.entryPoints.filter(e=>e.kind==='http-route').map(e=>e.label).sort(),['GET /api/pickup','POST /api/pickup']);
  const labels=new Map(report.components.map(c=>[c.id,c.label]));
  for(const e of report.entryPoints.filter(e=>e.kind==='http-route')) assert.ok(report.paths.some(path=>path.path[0]===e.id && path.path.map(id=>labels.get(id)).includes('sql:write:orders')));
});

test('an unsupported selected source reports an omission rather than silent empty success',t=>{
  const root=mkdtempSync(join(tmpdir(),'scanner-python-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  writeFileSync(join(root,'server.py'),'def route(): pass');
  const result=analyseProject(root,{include:['server.py']});
  assert.equal(result.files.length,0);
  assert.equal(result.omittedFiles,1);
  assert.ok(result.notices.some(item=>item.includes('Unsupported source language')));
  assert.ok(result.notices.some(item=>item.includes('No supported')));
});

