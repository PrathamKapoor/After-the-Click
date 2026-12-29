import { test } from 'node:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const entry=resolve('scripts/atc-cli.ts');
const sample=resolve('schemas/evaluator-v2/examples/reviewed-comparison.json');
function run(...args:string[]) { return spawnSync(process.execPath,[entry,...args],{encoding:'utf8'}); }
test('portable CLI validates, evaluates, and checks a receipt against a separately trusted digest', t=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-cli-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const valid=run('validate',sample); assert.equal(valid.status,0); assert.equal(JSON.parse(valid.stdout).valid,true);
 const denied=run('compare',sample); assert.equal(denied.status,2); assert.equal(JSON.parse(denied.stderr).code,'INVALID_INPUT');
 const result=run('compare',sample,'--trusted-readback'); assert.equal(result.status,0,result.stderr);
 const receipt=JSON.parse(result.stdout); assert.equal(receipt.receiptVersion,1); assert.match(receipt.digest,/^[a-f0-9]{64}$/);
 const path=join(dir,'receipt.json'); writeFileSync(path,result.stdout);
 const verified=run('verify',path,'--expected-sha256',receipt.digest); assert.equal(verified.status,0,verified.stderr);
 assert.equal(JSON.parse(verified.stdout).verified,true);
 const noAnchor=run('verify',path); assert.equal(noAnchor.status,2);
 receipt.payload.evaluation.result.finding='forged'; writeFileSync(path,JSON.stringify(receipt));
 const forged=run('verify',path,'--expected-sha256',receipt.digest); assert.equal(forged.status,3);
 assert.equal(JSON.parse(forged.stderr).code,'RECEIPT_MISMATCH');
});
test('comparison exit codes distinguish regression and unresolved from input errors',t=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-cli-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const input=JSON.parse(readFileSync(sample,'utf8')); const path=join(dir,'input.json');
 input.reviewed.obligations[0].predicate={kind:'lte',value:1};
 input.readbacks[1].reads[0].count=2; input.readbacks[1].reads[0].records.push('item-2');
 writeFileSync(path,JSON.stringify(input)); const regression=run('compare',path,'--trusted-readback');
 assert.equal(regression.status,10,regression.stderr); assert.equal(JSON.parse(regression.stdout).payload.evaluation.result.finding,'Regression');
 input.readbacks=[]; writeFileSync(path,JSON.stringify(input)); const unresolved=run('compare',path,'--trusted-readback');
 assert.equal(unresolved.status,11,unresolved.stderr); assert.equal(JSON.parse(unresolved.stdout).payload.evaluation.result.finding,'Unresolved comparison');
 assert.equal(run('validate',join(dir,'missing')).status,2);
});

test('checked-in receipt fixture verifies with the separately specified expected digest',()=>{
 const verified=run('verify',resolve('schemas/evaluator-v2/examples/receipt-v1.json'),'--expected-sha256',
  'cc2f8682808adb98a83ef31313e899d59b3b885038776f1af1f6d6b205321676');
 assert.equal(verified.status,0,verified.stderr);
});

test('detached Ed25519 verification requires a trusted public key and rejects forged content or signatures',t=>{
 const dir=mkdtempSync(join(tmpdir(),'atc-signed-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const receipt=JSON.parse(readFileSync('schemas/evaluator-v2/examples/receipt-v1.json','utf8').replace(/^\uFEFF/,''));
 const canonical=(value:unknown)=>JSON.stringify(value,(_key,item:unknown)=>item && typeof item==='object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,(item as Record<string,unknown>)[key]])) : item);
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const keyPath=join(dir,'public.pem'), sigPath=join(dir,'signature.b64'), receiptPath=join(dir,'receipt.json');
 writeFileSync(keyPath,publicKey.export({type:'spki',format:'pem'}));
 writeFileSync(sigPath,sign(null,Buffer.from(canonical(receipt.payload)),privateKey).toString('base64'));
 writeFileSync(receiptPath,JSON.stringify(receipt));
 const args=['verify',receiptPath,'--public-key',keyPath,'--signature',sigPath];
 assert.equal(run(...args).status,0);
 const signature=readFileSync(sigPath,'utf8'); writeFileSync(sigPath,Buffer.alloc(64).toString('base64'));
 assert.equal(run(...args).status,3); writeFileSync(sigPath,signature);
 receipt.payload.evaluation.result.finding='forged';
 receipt.digest=createHash('sha256').update(canonical(receipt.payload)).digest('hex');
 writeFileSync(receiptPath,JSON.stringify(receipt));
 assert.equal(run(...args).status,3);
 assert.equal(run('verify',receiptPath,'--public-key',keyPath).status,2);
});


test('CI examples enforce a real candidate regression and abstain on HTTP-only and withheld evidence',()=>{
 for (const [file,status,finding] of [
  ['http-only',11,'Unresolved comparison'],['regression',10,'Regression'],
  ['corrected',0,'No alert'],['withheld',11,'Unresolved comparison']
 ] as const) {
  const result=run('compare',resolve('examples/ci/'+file+'.json'),'--trusted-readback');
  assert.equal(result.status,status,file+' '+result.stderr);
  assert.equal(JSON.parse(result.stdout).payload.evaluation.result.finding,finding,file);
 }
});

test('CLI writes a separate receipt path and reruns an anchored receipt offline',t=>{
 const dir=mkdtempSync(join(tmpdir(),'atc replay space ')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const output=join(dir,'portable receipt.json');
 const comparison=run('compare',sample,'--trusted-readback','--output',output);
 assert.equal(comparison.status,0,comparison.stderr);
 assert.equal(readFileSync(output,'utf8'),comparison.stdout);
 assert.equal(run('compare',sample,'--trusted-readback','--output',output).status,2);
 const receipt=JSON.parse(comparison.stdout);
 const verified=run('verify',output,'--expected-sha256',receipt.digest);
 assert.equal(JSON.parse(verified.stdout).recomputed,true);
 const tampered=join(dir,'inconsistent receipt.json');
 receipt.payload.evaluation.result.finding='No such finding';
 const payload=JSON.stringify(receipt.payload,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)
   ?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
 receipt.digest=createHash('sha256').update(payload).digest('hex');
 writeFileSync(tampered,JSON.stringify(receipt));
 const rejected=run('verify',tampered,'--expected-sha256',receipt.digest);
 assert.equal(rejected.status,3,rejected.stderr);
 assert.equal(JSON.parse(rejected.stderr).code,'RECOMPUTATION_MISMATCH');
});
