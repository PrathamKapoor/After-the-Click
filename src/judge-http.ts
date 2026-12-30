import { createAdmissionBudget } from './release-readiness.ts';
import { InputError } from './contracts.ts';
import { executeJudgeRequest, judgeMetadata, judgeProvenance } from './judge-stateless.ts';

const MAX_BODY = 8192;
const MAX_IN_FLIGHT = 4;
const BODY_TIMEOUT_MS = 3000;
let active = 0;
const budget = createAdmissionBudget(240, 60000);
const headers = {
  'cache-control':'no-store',
  'content-type':'application/json; charset=utf-8',
  'x-content-type-options':'nosniff',
  'x-frame-options':'DENY',
  'referrer-policy':'strict-origin-when-cross-origin'
};
function reply(value:unknown,status=200,more?:Record<string,string>) {
  return new Response(JSON.stringify(value),{status,headers:{...headers,...more}});
}
async function readJson(request:Request):Promise<unknown> {
  const contentType=request.headers.get('content-type') ?? '';
  if (contentType.split(';')[0].trim().toLowerCase()!=='application/json')
    throw new InputError('content-type','expected application/json',415);
  const announced=request.headers.get('content-length');
  if (announced!==null) {
    const trimmed=announced.trim();
    if (!/^\d+$/.test(trimmed)) throw new InputError('body','invalid content-length',400);
    if (Number(trimmed)>MAX_BODY) throw new InputError('body','too large',413);
  }
  if (!request.body) throw new InputError('body','expected a JSON object');
  const reader=request.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0;
  let text='';
  const cutoff=AbortSignal.any([request.signal,AbortSignal.timeout(BODY_TIMEOUT_MS)]);
  const interrupt=()=>{void reader.cancel().catch(()=>{});};
  cutoff.addEventListener('abort',interrupt,{once:true});
  try {
    if(cutoff.aborted)throw new InputError('body','request interrupted',408);
    for (;;) {
      const {value,done}=await reader.read();
      if(cutoff.aborted)throw new InputError('body','request interrupted or timed out',408);
      if (done) break;
      size+=value.byteLength;
      if (size>MAX_BODY) {
        interrupt();
        throw new InputError('body','too large',413);
      }
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('body','malformed JSON');
  } finally {
    cutoff.removeEventListener('abort',interrupt);
    reader.releaseLock();
  }
}

/**
 * Public endpoints do not have trusted state or mutation authority. Reject cross-site
 * browser execution to avoid turning our bounded runner into another page's compute API.
 */
function sameOrigin(request:Request) {
  const origin=request.headers.get('origin');
  if (request.headers.get('sec-fetch-site')==='cross-site') return false;
  if (!origin) return true; // normal CLI and non-browser clients
  try { return new URL(origin).origin===new URL(request.url).origin; }
  catch { return false; }
}

export async function compareHandler(request:Request):Promise<Response> {
  const method=request.method.toUpperCase();
  if (method==='GET') return reply(judgeMetadata());
  if (method!=='POST') return reply({error:'Method not allowed'},405,{allow:'GET, POST'});
  if (!sameOrigin(request)) return reply({error:'Cross-origin execution is not permitted'},403);
  if (active>=MAX_IN_FLIGHT) return reply({error:'This instance is busy. Retry shortly.'},429,{'retry-after':'2'});
  if (!budget.take()) return reply({error:'This instance is temporarily rate limited.'},429,{'retry-after':'1'});
  active++;
  try {
    const input=await readJson(request);
    return reply(await executeJudgeRequest(input,{signal:request.signal}));
  } catch (error) {
    if (error instanceof InputError) return reply({error:error.message},error.status);
    if (request.signal.aborted) return reply({error:'Comparison interrupted'},408);
    // No host paths, stack traces, request values, or secrets returned.
    return reply({error:'Comparison could not be completed'},500);
  } finally {active--;}
}

function hasAuthEnv(env = process.env): boolean {
  if (env.VERCEL !== '1' && env.ATC_LOCAL_DEMO === '1') return true;
  const hasDb = Boolean(env.DATABASE_URL?.trim() || env.POSTGRES_URL?.trim());
  return Boolean(
    hasDb &&
    env.GOOGLE_CLIENT_ID?.trim() &&
    env.GOOGLE_CLIENT_SECRET?.trim() &&
    env.BETTER_AUTH_SECRET?.trim()
  );
}

export async function versionHandler(request:Request):Promise<Response> {
  if (request.method!=='GET') return reply({error:'Method not allowed'},405,{allow:'GET'});
  const provenance=judgeProvenance();
  const sourceAttested=provenance.sourceRevision!==null && provenance.sourceRevisionOrigin!=='build-manifest';
  return reply({status:'ok',...provenance,sourceAttested,authConfigured:hasAuthEnv()});
}
