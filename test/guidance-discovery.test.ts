import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { analyseProject } from '../src/source-analysis.ts';

test('discovers exact user-facing retry and response strings as unreviewed static candidates', () => {
  const root=mkdtempSync(join(tmpdir(),'atc-guidance-'));
  try {
    writeFileSync(join(root,'ui.tsx'),`export function View() { return <button onClick={retry}>Please try again.</button>; }\nexport function result() { return {message: "Your order was placed successfully."}; }\nconst internal = "a database identifier";\n`);
    const report=analyseProject(root);
    const candidates=(report as unknown as {guidance: {text:string;source:{file:string;startLine:number};classification:string;review:string;assumptions:string[]}[]}).guidance;
    assert.ok(candidates, 'analysis must return guidance candidates');
    assert.deepEqual(candidates.map(c=>c.text),['Please try again.','Your order was placed successfully.']);
    assert.equal(candidates[0].source.file,'ui.tsx');
    assert.equal(candidates[0].source.startLine,1);
    assert.equal(candidates[0].classification,'INFERRED');
    assert.equal(candidates[0].review,'awaiting review');
    assert.ok(candidates.every(c=>c.assumptions.length>0));
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test('discovers an error response argument without treating arbitrary strings as messages', () => {
  const root=mkdtempSync(join(tmpdir(),'atc-guidance-'));
  try {
    writeFileSync(join(root,'route.ts'),'export function GET() { return error("Pickup service unavailable. Please try again.", 503); }\nconst key = "retry-internal";');
    const report=analyseProject(root);
    assert.deepEqual(report.guidance.map(candidate=>candidate.text),['Pickup service unavailable. Please try again.']);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test('discovers exact local documentation and localisation wording without executing either', () => {
  const root=mkdtempSync(join(tmpdir(),'atc-guidance-'));
  try {
    writeFileSync(join(root,'app.ts'),'export const ready = true;');
    writeFileSync(join(root,'README.md'),'# Help\nPlease try again.\n');
    writeFileSync(join(root,'messages.json'),'{"status":"Registration failed."}');
    const report=analyseProject(root);
    assert.ok(report.guidance.some(c=>c.text==='Please try again.' && c.source.file==='README.md'));
    assert.ok(report.guidance.some(c=>c.text==='Registration failed.' && c.source.file==='messages.json'));
  } finally { rmSync(root,{recursive:true,force:true}); }
});
