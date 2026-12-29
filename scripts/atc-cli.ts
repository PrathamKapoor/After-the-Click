#!/usr/bin/env node
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { InputError } from '../src/input-error.ts';
import { evaluateInput, validateInput } from '../src/evaluator-contract.ts';

// Receipt v1 hashes canonical JSON of the payload, with recursively sorted object keys.
function canonical(value:unknown):string {
  return JSON.stringify(value, (_key,item:unknown) => item && typeof item==='object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,(item as Record<string,unknown>)[key]])) : item);
}
const sha256=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
function readJSON(path:string):unknown {
  if (!path || path.startsWith('-')) throw new Error('Expected a JSON file path.');
  if (statSync(path).size>8*1024*1024) throw new Error('Input exceeds 8 MiB.');
  return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
}
function object(value:unknown):Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
  return value as Record<string,unknown>;
}
function input(path:string) {
  const value=readJSON(path), item=object(value);
  if (item.schemaVersion!==2 || !['reviewed-comparison','imported-comparison'].includes(String(item.operation)))
    throw new Error('Expected a version 2 comparison envelope.');
  return value;
}
const usage='Usage: atc-cli.ts validate INPUT | compare INPUT [--trusted-readback] [--output OUTPUT] | verify RECEIPT (--expected-sha256 DIGEST | --public-key KEY --signature SIGNATURE)';
try {
  const args=process.argv.slice(2), command=args[0];
  if (command==='validate' && args.length===2) {
    const result=validateInput(input(args[1]));
    process.stdout.write(JSON.stringify({...result,cliVersion:1})+'\n');
  } else if (command==='compare' && args.length>=2) {
    const source=input(args[1]);
    const remaining=args.slice(2);
    const trustedReadback=remaining[0]==='--trusted-readback';
    if(trustedReadback)remaining.shift();
    const output=remaining.length===2 && remaining[0]==='--output' ? remaining[1] : undefined;
    if((remaining.length&&!output)||output?.startsWith('-'))throw new Error(usage);
    validateInput(source);
    const evaluation=evaluateInput(source,{trustedReadback});
    const payload={cliVersion:1,input:source,evaluation};
    const receipt={receiptVersion:1,algorithm:'sha256',digest:sha256(payload),payload};
    const serialized=JSON.stringify(receipt)+'\n';
    if(output)writeFileSync(output,serialized,{encoding:'utf8',flag:'wx'});
    process.stdout.write(serialized);
    const result=evaluation.result as {finding?:string;comparisonDisposition?:string;candidate?:{status?:string}};
    if(result.candidate?.status==='Refuted') process.exitCode=10;
    else if(result.finding==='Unresolved comparison' || result.comparisonDisposition!=='evaluated' || result.candidate?.status==='Unresolved') process.exitCode=11;
  } else if (command==='verify' && ((args.length===4 && args[2]==='--expected-sha256' && /^[a-f0-9]{64}$/.test(args[3])) ||
      (args.length===6 && args[2]==='--public-key' && args[4]==='--signature'))) {
    const receipt=object(readJSON(args[1]));
    const payload=object(receipt.payload);
    let anchorMatches:boolean;
    let method:string;
    if (args[2]==='--expected-sha256') {
      anchorMatches=receipt.digest===args[3]; method='trusted digest';
    } else {
      if (statSync(args[3]).size>16384 || statSync(args[5]).size>1024) throw new Error('Key or signature exceeds size limit.');
      const pem=readFileSync(args[3],'utf8');
      if (!/^-----BEGIN PUBLIC KEY-----/.test(pem)) throw new Error('Expected a PEM public key.');
      const key=createPublicKey(pem);
      if (key.asymmetricKeyType!=='ed25519') throw new Error('Expected an Ed25519 public key.');
      const signatureText=readFileSync(args[5],'utf8').trim();
      if (!/^[A-Za-z0-9+/]{86}==$/.test(signatureText)) throw new Error('Expected a base64 Ed25519 signature.');
      const signature=Buffer.from(signatureText,'base64');
      if (signature.length!==64 || signature.toString('base64')!==signatureText) throw new Error('Invalid signature encoding.');
      anchorMatches=verify(null,Buffer.from(canonical(payload),'utf8'),key,signature); method='trusted Ed25519 key';
    }
    if (receipt.receiptVersion!==1 || receipt.algorithm!=='sha256' || payload.cliVersion!==1 ||
        typeof receipt.digest!=='string' || !/^[a-f0-9]{64}$/.test(receipt.digest) || sha256(payload)!==receipt.digest || !anchorMatches) {
      process.stderr.write(JSON.stringify({code:'RECEIPT_MISMATCH',error:'Receipt does not match the supplied trust anchor.'})+'\n');
      process.exitCode=3;
    } else {
      const original=object(payload.input);
      const evaluation=evaluateInput(original,{trustedReadback:original.operation==='reviewed-comparison'});
      if(canonical(evaluation)!==canonical(payload.evaluation)){
        process.stderr.write(JSON.stringify({code:'RECOMPUTATION_MISMATCH',error:'The evaluation differs from local offline recomputation.'})+'\n');
        process.exitCode=3;
      } else process.stdout.write(JSON.stringify({cliVersion:1,receiptVersion:1,verified:true,digest:receipt.digest,method,
        recomputed:true,scope:'The anchor and offline evaluation match. Evidence authority is a separate check.'})+'\n');
    }
  } else throw new Error(usage);
} catch (error) {
  const message=error instanceof Error?error.message:'Unknown error';
  const ioCode=error instanceof Error?'code' in error?error.code:undefined:undefined;
  const infrastructure=['EACCES','EPERM','EIO','ENOSPC','EMFILE','ENFILE','EROFS'].includes(String(ioCode));
  process.stderr.write(JSON.stringify({code:infrastructure?'INFRASTRUCTURE_FAILURE':'INVALID_INPUT',error:message,
    ...(error instanceof InputError?{field:message.split(': ')[0]}:{})})+'\n');
  process.exitCode=infrastructure?4:2;
}
