import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyseProject, confirmManifest, scoreArchitecture } from '../src/source-analysis.ts';
import type { ArchitectureOracle } from '../src/source-analysis.ts';

const library = fileURLToPath(new URL('../fixtures/source-analysis/library', import.meta.url));
const oracle: ArchitectureOracle = JSON.parse(readFileSync(new URL('../fixtures/source-analysis/library-oracle.json', import.meta.url), 'utf8'));

test('local library source exposes route, cross-file calls and conditional durable candidates', () => {
  const report = analyseProject(library);
  const result = scoreArchitecture(report, oracle);
  assert.deepEqual(Object.fromEntries(Object.entries(result).map(([key, metric]) => [key, [metric.tp,metric.fp,metric.fn]])), {
    components:[4,0,0], calls:[3,0,0], entries:[1,0,0], effects:[3,0,0], sourceLocations:[8,0,0]
  });
  assert.ok(report.markers.some(marker => marker.kind === 'branch'));
  assert.ok(report.markers.some(marker => marker.kind === 'error-handler'));
  assert.ok(report.unresolved.some(item => item.name === 'fastify' && item.reason === 'external dependency'));
  assert.equal(report.manifest.status, 'DRAFT');
  assert.ok(report.paths.some(path => path.path.includes('domain/copies.js#holdCopy')));
  const revised = {...report.manifest, nodes: report.manifest.nodes.map(node => ({...node, label:'Reviewed ' + node.label}))};
  const confirmed = confirmManifest(report, revised);
  assert.equal(confirmed.status,'CONFIRMED');
  assert.equal(confirmed.sourceDigest,report.sourceDigest);
  assert.throws(() => confirmManifest(report,{...revised, sourceDigest:'changed'}), /source changed/);
  assert.throws(() => confirmManifest(report,{...revised, edges:[...revised.edges,{from:'missing',to:'missing',kind:'calls'}]}),/invalid edge/);
});
test('source analysis bounds reads and omits local secrets without running input files', t => {
  const dir = mkdtempSync(join(tmpdir(),'click-source-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'entry.ts'),"import { missing } from './missing.js';\nthrow new Error('must never run');\nexport function available() { return missing(); }");
  writeFileSync(join(dir,'credentials.ts'),"export const syntheticPrivateMarker = 'unpublish-this';");
  writeFileSync(join(dir,'configuration.ts'),"export const password = 'synthetic-private-value';");
  writeFileSync(join(dir,'.env'),"ANOTHER_SYNTHETIC_PRIVATE_VALUE=sentinel");
  writeFileSync(join(dir,'too-big.ts'),' '.repeat(262145));
  mkdirSync(join(dir,'node_modules'));
  writeFileSync(join(dir,'node_modules','third-party.ts'),"export const hidden = 'should not read';");
  const report = analyseProject(dir);
  assert.deepEqual(report.files.map(file=>file.file),['entry.ts']);
  assert.doesNotMatch(JSON.stringify(report),/syntheticPrivateMarker|unpublish-this|synthetic-private-value|ANOTHER_SYNTHETIC|third-party/);
  assert.ok(report.unresolved.some(item=>item.name === './missing.js'));
  assert.ok(report.omittedFiles >= 2);
  assert.throws(() => analyseProject(dir,{include:['../']}),/relative source paths/);
  assert.throws(() => analyseProject(dir,{include:['.env']}),/excluded source path/);
});
test('bundled application source reveals its native registration route and checked storage branches', () => {
  const root = fileURLToPath(new URL('..',import.meta.url));
  const report = analyseProject(root,{include:['src/main.ts','src/contracts.ts','src/fixture.ts','src/server.ts','public/app.js']});
  assert.ok(report.entryPoints.some(entry=>entry.label === 'POST /register/*'));
  assert.ok(report.effects.some(effect=>effect.label === 'sql:write:effects'));
  assert.ok(report.markers.some(marker=>marker.kind === 'configuration' && marker.label==='DEMO_DIR'));
  assert.ok(report.effects.some(effect=>effect.label === 'sql:transaction'));
  assert.ok(report.components.some(node=>node.id==='src/fixture.ts#RegistrationRun.submit'));
});
