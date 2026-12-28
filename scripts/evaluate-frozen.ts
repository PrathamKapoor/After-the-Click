import { readFileSync } from 'node:fs';
import { InputError } from '../src/contracts.ts';
import { evaluateInput, validateInput } from '../src/evaluator-contract.ts';
let inputForError:unknown;
function property(value:unknown,key:string|number):unknown { return value !== null && typeof value==='object' ? (value as Record<string|number,unknown>)[key] : undefined; }
const usage = 'Usage: node scripts/evaluate-frozen.ts [--trusted-readback] [--validate-only] [input.json|-]';
try {
 const args=process.argv.slice(2), flags=['--trusted-readback','--validate-only'];
 const sources=args.filter(arg=>!flags.includes(arg));
 if(flags.some(flag=>args.filter(arg=>arg===flag).length>1) || sources.length>1 || sources.some(arg=>arg!=='-' && arg.startsWith('-'))) throw new Error(usage);
 const raw=readFileSync(sources[0] && sources[0]!=='-' ? sources[0] : 0,'utf8').replace(/^\uFEFF/,'');
 const input=JSON.parse(raw); inputForError=input;
 const result=args.includes('--validate-only') ? validateInput(input) : evaluateInput(input,{trustedReadback:args.includes('--trusted-readback')});
 process.stdout.write(JSON.stringify(result)+'\n');
} catch(error) {
 const message=error instanceof Error ? error.message : String(error);
 const field=error instanceof InputError ? message.split(': ')[0] : undefined;
 const row=field?.match(/^observations\[(\d+)\](?:\.(.*))?$/);
 const read=field?.match(/^readbacks\[(\d+)\]\.reads\[(\d+)\](?:\.(.*))?$/);
 const item = row ? property(property(inputForError,'observations'),Number(row[1])) : read ? property(property(property(property(inputForError,'readbacks'),Number(read[1])),'reads'),Number(read[2])) : undefined;
 const effect=property(item,'effect');
 process.stderr.write(JSON.stringify({error:message,code:error instanceof InputError?'INVALID_INPUT':'INVALID_REQUEST',...(field ? {field} : {}), ...(row ? {index:Number(row[1]), scope:'observation', ...(typeof effect==='string'?{effect}:{}), message, mayContinue:false, affectsCompleteness:true} : {}), ...(read ? {index:Number(read[2]), readbackIndex:Number(read[1]), scope:'read', ...(typeof effect==='string'?{effect}:{}), message, mayContinue:false, affectsCompleteness:true} : {})})+'\n');
 process.exitCode=1;
}
