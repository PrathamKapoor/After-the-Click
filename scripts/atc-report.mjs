// Offline portable view of the receipt, not current runtime acceptance. All visible
// values are allowlisted. Never export raw identifiers, row payloads or target stdout.
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,lstatSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const digest=/^[a-f0-9]{64}$/,revision=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
function read(dir,name){const p=join(dir,name),s=lstatSync(p);if(!s.isFile()||s.size>8*1024*1024)throw Error('Invalid or oversized '+name);return JSON.parse(readFileSync(p,'utf8'));}
function fail(msg,code=2){throw Object.assign(Error(msg),{exit:code});}
function human(r){return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\'"><title>After the Click: offline evidence</title><style>body{max-width:55rem;margin:2rem auto;padding:0 1rem;font:1rem/1.5 system-ui;color:#182d28}code{overflow-wrap:anywhere}td,th{padding:.5rem;text-align:left;border-bottom:1px solid #abc}caption{text-align:left;font-weight:bold}table{border-collapse:collapse}</style><main><h1>After the Click</h1><p>Recorded local finding. Not a fresh runtime check.</p><p>Trust anchor: '+r.anchor+'.</p><p>Baseline: <code>'+r.baseline+'</code><br>Candidate: <code>'+r.candidate+'</code></p><table><caption>Reviewed obligations</caption><thead><tr><th>Clause</th><th>Baseline</th><th>Candidate</th></tr></thead><tbody>'+r.clauses.map(c=>'<tr><th scope="row">'+c.number+'</th><td>'+c.baseline+'</td><td>'+c.candidate+'</td></tr>').join('')+'</tbody></table><p>Receipt: <code>'+r.receiptDigest+'</code></p><p>Only statuses and immutable revision identifiers are included. Source rows, identifiers, paths and credentials are excluded. A receipt cannot prove current evidence authority or absence of other effects.</p></main></html>\n';}
export function buildSavedReport(args,legacy){
 const [dir,...options]=args;if(!dir||dir.startsWith('-'))fail('report EVIDENCE_DIR [--expected-sha256 RECEIPT_DIGEST] [--html NEW_FILE | --bundle NEW_DIR]');
 const opts={};while(options.length){const key=options.shift();if(!['--expected-sha256','--html','--bundle'].includes(key)||!options.length||opts[key]||options[0].startsWith('-'))fail('Invalid report option');opts[key]=options.shift();}
 if(opts['--html']&&opts['--bundle'])fail('Choose one export format');
 const expected=opts['--expected-sha256'];if((opts['--html']||opts['--bundle'])&&!expected)fail('Export needs the receipt SHA-256 from a separate trusted handoff');
 const gate=read(dir,'gate-result.json'),receipt=read(dir,'receipt.json'),input=read(dir,'input.json');
 if(!digest.test(receipt.digest)||gate.receiptDigest!==receipt.digest||JSON.stringify(input)!==JSON.stringify(receipt.payload?.input))fail('Gate, input and receipt disagree; do not rely on this report.',3);
 const anchor=expected??receipt.digest;if(!digest.test(anchor))fail('Invalid anchor');
 const checked=spawnSync(process.execPath,[join(root,'scripts',legacy),'verify',join(resolve(dir),'receipt.json'),'--expected-sha256',anchor],{encoding:'utf8',timeout:15000,maxBuffer:32768});
 if(checked.status!==0)fail('Receipt or offline recomputation disagrees; report withheld.',checked.status===3?3:2);
 const evaluation=receipt.payload.evaluation.result,comparison=input.comparison;
 const baseline=comparison?.baseline?.revision,candidate=comparison?.candidate?.revision;
 if(!revision.test(baseline)||!revision.test(candidate))fail('Invalid revision',3);
 const clauses=evaluation.baseline?.clauses?.map((c,i)=>({number:i+1,baseline:c.status,candidate:evaluation.candidate?.clauses?.[i]?.status}));
 if(!Array.isArray(clauses)||!clauses.length||clauses.some(c=>![c.baseline,c.candidate].every(s=>['Supported in tested cases','Refuted','Unresolved','Not applicable'].includes(s))))fail('Invalid clause statuses',3);
 const report={schemaVersion:1,status:'saved-report',verifiedLive:false,scope:'historical offline evaluation only',anchor:expected?'externally supplied receipt digest':'self-reported digest; no external anchor',receiptDigest:receipt.digest,baseline,candidate,clauses};
 if(opts['--html'])writeFileSync(resolve(opts['--html']),human(report),{flag:'wx'});
 if(opts['--bundle']){const dest=resolve(opts['--bundle']);mkdirSync(dest);const files={'report.json':JSON.stringify(report,null,2)+'\n','index.html':human(report)};for(const [name,contents] of Object.entries(files))writeFileSync(join(dest,name),contents,{flag:'wx'});writeFileSync(join(dest,'SHA256SUMS.txt'),Object.entries(files).map(([n,c])=>createHash('sha256').update(c).digest('hex')+'  '+n).join('\n')+'\n',{flag:'wx'});}
 return report;
}
