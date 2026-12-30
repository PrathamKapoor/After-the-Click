/** Local preview using the same Web handlers as Vercel, not the private server. */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, relative, isAbsolute, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import compare from '../api/compare.ts';
import version from '../api/version.ts';
import health from '../api/health.ts';
import ready from '../api/ready.ts';
import auth from '../api/auth/[...path].ts';
import workspace from '../api/workspace/[...path].ts';
import runner from '../api/runner/[...path].ts';
import { createAuthSetup, initializeAuthStorage } from '../src/platform/auth.ts';
import { handleAuthRequest, handleWorkspaceRequest } from '../src/platform/workspace-http.ts';

// Build 33B: with ATC_LOCAL_DEMO=1 (loopback dev tool only, never deployed)
// the preview serves the real product APIs against an isolated in-memory
// workspace database with the test-only password provider enabled, so the
// full developer workflow is drivable locally without hosted credentials.
// This is not a hosted authentication bypass: the deployed functions in
// api/*.ts keep the production configuration and Google sign-in deferral.
const port = Number(process.env.PORT || 4174);
if (!Number.isInteger(port) || port<0 || port>65535) throw new Error('PORT must be an integer between 0 and 65535');
const localOrigin='http://127.0.0.1:'+port;
let localDemo = null;
if (process.env.ATC_LOCAL_DEMO === '1') {
  if(port===0) throw Error('ATC_LOCAL_DEMO requires an explicit nonzero PORT for exact callback origin');
  const setup = createAuthSetup({
    environment: {
      databaseUrl: 'sqlite-memory://local-demo',
      googleClientId: 'local-demo-client',
      googleClientSecret: 'local-demo-secret',
      authSecret: 'local-demo-secret-do-not-use-in-production',
      allowTestPasswordAuth: true,
      rateLimitEnabled: false,
      publicOrigin: localOrigin
    },
    databaseConfig: { sqliteFile: ':memory:' }
  });
  if (setup.available) {
    await initializeAuthStorage(setup);
    localDemo = setup;
    console.log('ATC_LOCAL_DEMO: product APIs served against an isolated in-memory workspace (loopback only)');
  }
}
const localDemoApi = (handler, request) => {
  if (!localDemo) return undefined;
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (handler === 'auth') return url.pathname.startsWith('/api/auth') ? handleAuthRequest(localDemo, request) : undefined;
  return url.pathname.startsWith('/api/workspace') || url.pathname.startsWith('/api/runner') ? handleWorkspaceRequest(localDemo, request) : undefined;
};

const root = fileURLToPath(new URL('../',import.meta.url));
const dist = resolve(root,'judge-web/dist');


const LOCAL_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";
function headersToNode(headers) {
  const out = {};
  for (const [key, value] of headers) {
    if (key.toLowerCase() !== 'set-cookie') out[key] = value;
  }
  const cookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  if (cookies.length) out['set-cookie'] = cookies;
  return out;
}

// A local checkout gets a revision only when the actual source tree is clean.
delete process.env.ATC_SOURCE_REVISION;
try {
  const execOptions = {cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']};
  if (!execFileSync('git',['status','--porcelain','--untracked-files=normal'],execOptions).trim())
    process.env.ATC_SOURCE_REVISION=execFileSync('git',['rev-parse','HEAD'],execOptions).trim();
} catch {/* Source identity can remain unavailable; never guess. */}
const mime={
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp',
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.woff2':'font/woff2','.woff':'font/woff',
  '.ico':'image/x-icon','.json':'application/json; charset=utf-8','.mp4':'video/mp4'
};

const routes=new Map([['/api/compare',compare],['/api/version',version],['/api/health',health],['/api/ready',ready]]);
const prefixRoutes=[['/api/auth/',auth],['/api/workspace/',workspace],['/api/runner/',runner]];
const server=createServer(async (req,res)=>{
  try {
    // Bound to loopback. Accept only a local host name to prevent DNS-rebinding
    // requests and allow same-origin Vite proxying when configured.
    const host=req.headers.host ?? '';
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host)) {
      res.writeHead(400); res.end('Invalid local host'); return;
    }
    const url=new URL(req.url ?? '/',`http://${host}`);
    if (url.origin!==`http://${host}`) {res.writeHead(400);res.end('Invalid local request target');return;}
    // Local demo mode: real product APIs against the isolated local workspace.
    if (localDemo && (url.pathname.startsWith('/api/auth') || url.pathname.startsWith('/api/workspace') || url.pathname.startsWith('/api/runner'))) {
      const forbidden=new Set(['connection','keep-alive','transfer-encoding','content-length','upgrade','expect','host']);
      const headers={};
      for (const [key,value] of Object.entries(req.headers)) { if (!forbidden.has(key.toLowerCase())) headers[key]=value; }
      headers.host='127.0.0.1:'+port;
      const request=new Request(`${localOrigin}${url.pathname}${url.search}`,{method:req.method,headers,body:req.method==='GET'||req.method==='HEAD'?undefined:Readable.toWeb(req),duplex:'half'});
      const response=url.pathname.startsWith('/api/auth')
        ? await handleAuthRequest(localDemo,request)
        : await handleWorkspaceRequest(localDemo,request);
      res.writeHead(response.status,headersToNode(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const route=routes.get(url.pathname)
      ?? prefixRoutes.find(([prefix])=>url.pathname.startsWith(prefix))?.[1];
    if (route) {
      const controller=new AbortController();
      req.once('aborted',()=>controller.abort());
      res.once('close',()=>{if(!res.writableEnded)controller.abort();});
      const method=req.method??'GET';
      const init={method,headers:req.headers,signal:controller.signal,
        ...(method==='GET'||method==='HEAD'?{}:{body:Readable.toWeb(req),duplex:'half'})};
      const answer=await route.fetch(new Request(url,init));
      res.writeHead(answer.status,headersToNode(answer.headers));
      if (answer.body) await pipeline(Readable.fromWeb(answer.body),res);
      else res.end();
      return;
    }
    if (url.pathname.startsWith('/api/')) {res.writeHead(404);res.end('Unknown public endpoint');return;}
    if (!['GET','HEAD'].includes(req.method??'')) {res.writeHead(405);res.end();return;}
    let decoded;
    try {decoded=decodeURIComponent(url.pathname);} catch {res.writeHead(400);res.end();return;}
    const file=resolve(dist,'.'+(decoded==='/'?'/index.html':decoded));
    const within=relative(dist,file);
    if (within==='..'||within.startsWith('..'+sep)||isAbsolute(within)) {res.writeHead(403);res.end();return;}
    if (!existsSync(file)||!statSync(file).isFile()) {
      res.writeHead(decoded==='/'?503:404,{'content-type':'text/plain; charset=utf-8'});
      res.end(decoded==='/'?'Build the public judge UI first: npm --prefix judge-web ci && npm run build:judge':'Not found');
      return;
    }
    const contentType = mime[extname(file).toLowerCase()]??'application/octet-stream';
    res.writeHead(200,{
      'content-type':contentType,
      'x-content-type-options':'nosniff',
      'x-frame-options':'DENY',
      'referrer-policy':'strict-origin-when-cross-origin',
      'permissions-policy':'camera=(), microphone=(), geolocation=()',
      ...(contentType.startsWith('text/html') ? {'content-security-policy':LOCAL_CSP} : {}),
      'cache-control':'no-store'
    });
    if (req.method==='HEAD') res.end();
    else await pipeline(createReadStream(file),res);
  } catch {
    if (!res.headersSent) res.writeHead(500,{'content-type':'text/plain'});
    if (!res.writableEnded) res.end('Local judge request failed');
  }
});
server.listen(port,'127.0.0.1',()=>{
  const address=server.address();
  console.log('Stateless judge preview: http://127.0.0.1:'+address.port);
});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close());
