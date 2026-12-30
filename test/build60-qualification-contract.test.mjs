import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const base=fileURLToPath(new URL('../fixtures/qualification60/',import.meta.url)),read=p=>readFileSync(resolve(base,p)),parse=p=>JSON.parse(read(p));
test('original blind evaluation protocol and scoring key hashes remain frozen',()=>{
 const seal=parse('seal.json'),expect={'plan.json':'64a41e98fab906606c4f72bb5c0eb4845abf1f2cc07a40dbc06bef1c757e0c3a','private-scoring/key.json':'6db5347dce752f9760cb8da090766f8bb0eaf288f10ee837d6be30d194222725','private-scoring/rules.json':'03265e7543d849f828660462528760d72bc5760e218041cb207203fab0ff5edd'};
 assert.deepEqual(seal.digests,expect);for(const [p,d] of Object.entries(expect))assert.equal(createHash('sha256').update(read(p)).digest('hex'),d);
});
test('protocol partitions contain unique fixture/condition cases, no expected verdict in runner plan',()=>{
 const plan=parse('plan.json'),key=parse('private-scoring/key.json');assert.equal(plan.length,100);assert.equal(new Set(plan.map(c=>c.id)).size,100);
 assert.deepEqual(plan.map(c=>c.id),key.map(c=>c.id));assert.equal(plan.filter(c=>c.partition==='holdout').length,20);
 const families=new Set(plan.map(c=>c.app));assert.equal(families.size,10);
 for(const app of families){assert.ok(readdirSync(resolve(base,'targets')).includes(app+'.py'));assert.equal(new Set(key.filter(c=>c.app===app).map(c=>c.condition)).size,10);}
 for(const c of plan){assert.ok(!('expected' in c));assert.ok(!('physicalCount' in c));}
});
test('physical fault denominator includes deliberately unobservable effects',()=>{
 const k=parse('private-scoring/key.json'),fault=k.filter(c=>c.physicalCount>1);assert.equal(fault.length,50);assert.equal(fault.filter(c=>c.expected==='contradicted').length,30);assert.equal(k.filter(c=>c.expected==='unresolved').length,30);
});
