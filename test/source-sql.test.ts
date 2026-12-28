import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyseProject } from '../src/source-analysis.ts';

test('recognises direct SQLite run and const aliases while dynamic SQL remains unresolved', t => {
  const dir = mkdtempSync(join(tmpdir(),'click-source-sql-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'storage.ts'), [
    "import { Database as LocalLedger } from 'sqlite3';",
    "const db = new LocalLedger(':memory:');",
    'const connection = db;',
    "const statement = 'INSERT INTO bookings VALUES (?)';",
    'export function book(id: string, dynamicSql: string) {',
    '  connection.run(statement, id);',
    "  db.run('UPDATE booking_stats SET count = count + 1');",
    '  connection.run(dynamicSql, id);',
    "  const prepared = db.prepare('INSERT INTO tasks VALUES (?)');",
    "  prepared.run('UPDATE pretend SET field = 1');",
    '}',
    "export function unrelated(command: {run(value: string): void}) { command.run('UPDATE pretend SET field = 1'); }"
  ].join('\n'));
  const report = analyseProject(dir);
  assert.deepEqual(report.effects.map(node => [node.label,node.source.startLine]),[
    ['sql:write:bookings',6],['sql:write:booking_stats',7],['sql:write:tasks',9]
  ]);
  assert.deepEqual(report.unresolved.filter(site => site.reason === 'statement unavailable or dynamic').map(site => site.source.startLine),[8]);
});

test('native HTTP guard scopes route calls and static SQL batches keep distinct effect sites', t => {
  const dir = mkdtempSync(join(tmpdir(),'click-native-sql-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'adapter.ts'), [
    "import { createServer } from 'node:http';",
    "import { DatabaseSync } from 'node:sqlite';",
    'class Lending {',
    '  constructor() {}',
    '  reserve(db: DatabaseSync) {',
    "    db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE holds(id TEXT);",
    "      INSERT INTO holds VALUES ('id;not another statement'); BEGIN IMMEDIATE;`);",
    '  }',
    '}',
    'export function mount(db: DatabaseSync) {',
    '  const lending = new Lending();',
    '  createServer(req => {',
    '    try {',
    "      if (req.method !== 'POST' || req.url !== '/holds') throw new Error('unavailable');",
    '      lending.reserve(db);',
    '    } catch (error) { console.warn(error); }',
    '  });',
    '  return {inspect: () => lending.reserve(db)};',
    '}'
  ].join('\n'));
  const report = analyseProject(dir);
  assert.deepEqual(report.entryPoints.map(node=>node.label),['POST /holds']);
  const call = (from:string,to:string) => report.edges.some(edge=>edge.kind==='calls' && edge.from===from && edge.to===to);
  assert.ok(call('adapter.ts#route:POST /holds','adapter.ts#Lending.reserve'));
  assert.ok(call('adapter.ts#mount','adapter.ts#Lending.constructor'));
  assert.ok(call('adapter.ts#mount.inspect','adapter.ts#Lending.reserve'));
  assert.ok(!call('adapter.ts#mount','adapter.ts#Lending.reserve'));
  assert.deepEqual(report.effects.map(effect=>[effect.label,effect.source.startLine]),[
    ['sql:schema',6],['sql:write:holds',6],['sql:transaction',6]
  ]);
});
