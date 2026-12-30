/** Verify actual served frontend artifacts and bounded disposable Workshop backend.
 * Use only a disposable local wrapper, or an explicitly owner-approved preview.
 * No auth, migration, deployment, or reset actions here. */
import { createHash } from 'node:crypto';
import { verifyEntryClosure } from './frontend-build-manifest.mjs';
import { createJudgeRequest, judgeDefaults, judgeProtocol, judgeEvaluator } from '../src/judge-contract.ts';
import { validateJudgeResponse } from '../src/judge-response.ts';
const [rawUrl,expected]=process.argv.slice(2);
if (!rawUrl||!expected||!(/^[a-f0-9]{40}$/i.test(expected))) {
 console.error('Usage: node scripts/verify-release-readiness.mjs http://127.0.0.1:4174 EXPECTED_FULL_SHA');
 process.exit(2);
}
const base=new URL(rawUrl);
if(base.username||base.password||!['http:','https:'].includes(base.protocol)||base.pathname!=='/'||base.search||base.hash) throw Error('Supply exact origin without credentials or path');
if(!['127.0.0.1','localhost','[::1]'].includes(base.hostname)) {
 console.error('This automatic check is loopback-only. Verify a permitted hosted preview manually.');
 process.exit(2);
}
const get=async path=>{
 const response=await fetch(new URL(path,base),{signal:AbortSignal.timeout(30000),redirect:'error',cache:'no-store'});
 if (!response.ok) throw Error(`GET ${path}: ${response.status}`);
 return response;
};
const health=await (await get('/api/health')).json();
const ready=await (await get('/api/ready')).json();
const version=await (await get('/api/version')).json();
const manifest=await (await get('/atc-build-manifest.json')).json();
if(health.status!=='alive'||ready.status!=='ready'||ready.checks.disposableStorage!=='passed') throw Error('Workshop readiness unavailable');
if(manifest.schema!=='atc-frontend-build/v1'||version.sourceRevision!==expected||ready.sourceRevision!==expected||
   manifest.sourceRevision!==expected||version.sourceAttested!==true) throw Error('Frontend/backend revision mismatch or unavailable');
const entries=Object.entries(manifest.files??{});
if(!entries.length||!Object.hasOwn(manifest.files,'index.html')||!entries.some(([name])=>name.endsWith('.js'))) throw Error('Frontend incomplete');
const landing=Buffer.from(await (await get('/')).arrayBuffer());
const entry=manifest.files['index.html'];
if(landing.length!==entry.bytes||createHash('sha256').update(landing).digest('hex')!==entry.sha256)
 throw Error('Served root differs from indexed HTML');
const referencedEntryAssets=verifyEntryClosure(landing.toString('utf8'),manifest.files,base);
for(const [name,declared] of entries) {
 if (name.startsWith('/')||name.split('/').some(segment=>!segment||segment==='.'||segment==='..')||name.includes('\\')) throw Error('Unsafe artifact path');
 const bytes=Buffer.from(await (await get('/'+name.split('/').map(encodeURIComponent).join('/'))).arrayBuffer());
 if(bytes.length!==declared.bytes||createHash('sha256').update(bytes).digest('hex')!==declared.sha256) throw Error('Frontend artifact mismatch: '+name);
}
// The live route itself must exist and be bound to the very same runtime. A health
// endpoint is not evidence that the promised comparison can execute.
const metadata=await (await get('/api/compare')).json();
const keys=['mode','version','protocol','evaluator','sourceRevision','sourceRevisionOrigin','engine','runtime'];
if(keys.some(key=>typeof version[key]!=='string'||!version[key]||metadata.provenance?.[key]!==version[key])||
   version.mode!=='stateless-judge'||version.protocol!==judgeProtocol||version.evaluator!==judgeEvaluator||
   version.engine!=='managed-sqlite'||ready.revisionOrigin!==version.sourceRevisionOrigin||
   manifest.revisionOrigin!==version.sourceRevisionOrigin||metadata.limits?.persistence!==false||
   metadata.limits?.liveCooked!==false||metadata.defaults?.workflow!=='workshop')
 throw Error('Comparison-route identity or capability mismatch');
const comparisonChecks=[];
for(const withhold of [false,true]) {
 const input=await createJudgeRequest({...judgeDefaults,withhold},metadata,crypto.randomUUID(),1);
 const response=await fetch(new URL('/api/compare',base),{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!response.ok) throw Error('Actual Workshop comparison failed: '+response.status);
 const result=await response.json();
 await validateJudgeResponse(result,input,metadata);
 const expected=withhold?'Unresolved comparison':'Regression';
 if(result.comparison?.finding!==expected)throw Error('Unexpected bounded Workshop outcome');
 comparisonChecks.push({withhold,status:response.status,finding:result.comparison.finding,receiptDigest:result.evidence.receiptDigest});
}
console.log(JSON.stringify({status:'passed',expected,filesVerified:entries.length,referencedEntryAssets,comparisonChecks,health,ready,backendVersion:version,frontendRevision:manifest.sourceRevision,limits:'Loopback stateless Workshop only; not hosted runner, auth, DB, or external attestation'},null,2));
