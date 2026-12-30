import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { buildSourceIdentity, writeFrontendManifest } from '../scripts/frontend-build-manifest.mjs';
import { createJudgeRequest, judgeDefaults } from '../src/judge-contract.ts';
import { validateJudgeResponse } from '../src/judge-response.ts';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const smokeScript = join(root, 'scripts/smoke-candidate-revision.mjs');

function clearEnv() {
  const keys = [
    'DATABASE_URL',
    'POSTGRES_URL',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'BETTER_AUTH_SECRET',
    'PUBLIC_ORIGIN',
    'BETTER_AUTH_URL',
    'VERCEL',
    'VERCEL_ENV',
    'VERCEL_GIT_COMMIT_SHA',
    'ATC_SOURCE_REVISION'
  ];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

function headerMap(headersConfig, source) {
  const rule = headersConfig.find(item => item.source === source);
  assert.ok(rule, `missing vercel.json headers rule for ${source}`);
  return Object.fromEntries(rule.headers.map(h => [h.key.toLowerCase(), h.value]));
}

function stageIsolatedFunction(directory, config, entry, asJs = false) {
  const included = config.functions[entry]?.includeFiles ?? config.functions['api/**/*.ts']?.includeFiles;
  const patterns = [];
  if (typeof included === 'string') {
    if (included.startsWith('{') && included.endsWith('}')) {
      patterns.push(...included.slice(1, -1).split(',').map(s => s.trim()));
    } else {
      patterns.push(included);
    }
  }
  const files = new Set(['package.json']);
  for (const pattern of patterns) {
    for (const file of globSync(pattern, { cwd: root })) files.add(file);
  }
  for (const file of files) {
    const target = join(directory, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(root, file), target);
  }
  const outEntry = join(directory, asJs ? entry.replace(/\.ts$/, '.js') : entry);
  mkdirSync(dirname(outEntry), { recursive: true });
  copyFileSync(join(root, entry), outEntry);
  return outEntry;
}

test('vercel.json enforces packaging, security headers, no-store, and avoids blind SPA soft-404 rewrite', () => {
  const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
  assert.equal(config.framework, null);
  assert.equal(config.outputDirectory, 'judge-web/dist');
  assert.equal(config.buildCommand, 'npm --prefix judge-web run build');
  assert.equal(config.functions['api/compare.ts'].maxDuration, 10);
  assert.equal(config.functions['api/compare.ts'].includeFiles, '{src/**/*.ts,src/generated-release-identity.json,public/app.js}');
  assert.equal(config.functions['api/version.ts'].includeFiles, '{src/**/*.ts,src/generated-release-identity.json}');
  assert.equal(config.functions['api/**/*.ts'].includeFiles, '{src/**/*.ts,src/generated-release-identity.json}');
  assert.equal(config.rewrites, undefined, 'no blind catch-all rewrite turning missing assets into soft-404s');

  const globalHeaders = headerMap(config.headers, '/(.*)');
  assert.equal(globalHeaders['x-content-type-options'], 'nosniff');
  assert.equal(globalHeaders['x-frame-options'], 'DENY');
  assert.equal(globalHeaders['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.match(globalHeaders['permissions-policy'] ?? '', /camera=\(\)/);
  assert.match(globalHeaders['strict-transport-security'] ?? '', /max-age=\d+/);
  assert.match(globalHeaders['content-security-policy'] ?? '', /default-src 'self'/);
  assert.match(globalHeaders['content-security-policy'] ?? '', /script-src 'self'/);
  assert.doesNotMatch(globalHeaders['content-security-policy'] ?? '', /unsafe-eval/);

  assert.equal(headerMap(config.headers, '/api/(.*)')['cache-control'], 'no-store');
  assert.equal(headerMap(config.headers, '/atc-build-manifest.json')['cache-control'], 'no-store');
});

test('.vercelignore excludes sensitive/non-runtime files while retaining build-required imports', () => {
  const path = join(root, '.vercelignore');
  assert.equal(existsSync(path), true, '.vercelignore must exist');
  const lines = readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));

  for (const required of [
    '.git',
    '.env*',
    '.local',
    'node_modules',
    'judge-web/node_modules',
    'judge-web/dist',
    'docs',
    'test',
    'tests',
    '*.sqlite*',
    '*.db*',
    '*.log',
    '*.zip',
    'scripts/*',
    '!scripts/frontend-build-manifest.mjs',
    'fixtures/cooked',
    'fixtures/qualification60',
    'fixtures/library-runtime/outcome-oracle.json',
    'public/demo',
    'public/index.html'
  ]) {
    assert.ok(lines.includes(required), `.vercelignore missing required rule: ${required}`);
  }
  assert.ok(!lines.includes('fixtures/*'), 'avoid fixtures/* rule that breaks Vercel nested negation for recorded-replay-v1.json');
  assert.ok(!lines.includes('fixtures/library-runtime/recorded-replay-v1.json'));
  assert.ok(!lines.includes('public/app.js'));
});

test('all anonymous api/*.ts functions load from vercel.json includeFiles alone and behave cleanly with zero env vars', async t => {
  const restoreEnv = clearEnv();
  t.after(restoreEnv);
  const directory = mkdtempSync(join(tmpdir(), 'atc-hosting-bundle-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));

  const versionMod = (await import(pathToFileURL(stageIsolatedFunction(directory, config, 'api/version.ts', true)).href)).default;
  const healthMod = (await import(pathToFileURL(stageIsolatedFunction(directory, config, 'api/health.ts', true)).href)).default;
  const readyMod = (await import(pathToFileURL(stageIsolatedFunction(directory, config, 'api/ready.ts', true)).href)).default;
  const compareMod = (await import(pathToFileURL(stageIsolatedFunction(directory, config, 'api/compare.ts', true)).href)).default;

  // 1. VERCEL=1 without VERCEL_GIT_COMMIT_SHA — even if ATC_SOURCE_REVISION is set (anti-spoofing)
  process.env.VERCEL = '1';
  process.env.ATC_SOURCE_REVISION = 'a'.repeat(40);
  const vUnset = await versionMod.fetch(new Request('https://candidate.example/api/version'));
  assert.equal(vUnset.status, 200);
  assert.equal(vUnset.headers.get('cache-control'), 'no-store');
  assert.equal(vUnset.headers.get('x-frame-options'), 'DENY');
  assert.equal(vUnset.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(vUnset.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  const vUnsetBody = await vUnset.json();
  const manifestUnset = buildSourceIdentity({ VERCEL: '1', ATC_SOURCE_REVISION: 'a'.repeat(40) }, directory);
  assert.equal(vUnsetBody.sourceRevision, null);
  assert.equal(vUnsetBody.sourceRevisionOrigin, 'unavailable');
  assert.equal(vUnsetBody.sourceAttested, false);
  assert.equal(manifestUnset.sourceRevision, null);
  assert.equal(manifestUnset.revisionOrigin, 'unavailable');

  // 2. VERCEL=1 with valid VERCEL_GIT_COMMIT_SHA — matches frontend manifest identity
  const sha = 'b'.repeat(40);
  process.env.VERCEL_GIT_COMMIT_SHA = sha.toUpperCase();
  const vSet = await versionMod.fetch(new Request('https://candidate.example/api/version'));
  const vSetBody = await vSet.json();
  const manifestSet = buildSourceIdentity({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: sha.toUpperCase() }, directory);
  assert.equal(vSetBody.sourceRevision, sha);
  assert.equal(vSetBody.sourceRevisionOrigin, 'vercel-git');
  assert.equal(vSetBody.sourceAttested, true);
  assert.equal(manifestSet.sourceRevision, sha);
  assert.equal(manifestSet.revisionOrigin, 'vercel-git');

  // 3. Health & Ready probes — distinct scopes and honest headers
  const hRes = await healthMod.fetch(new Request('https://candidate.example/api/health'));
  assert.equal(hRes.status, 200);
  assert.equal(hRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(hRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await hRes.json(), { status: 'alive', scope: 'stateless-workshop' });
  assert.equal((await healthMod.fetch(new Request('https://candidate.example/api/health', { method: 'HEAD' }))).status, 405);

  const rRes = await readyMod.fetch(new Request('https://candidate.example/api/ready'));
  assert.equal(rRes.status, 200);
  assert.equal(rRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(rRes.headers.get('cache-control'), 'no-store');
  const rBody = await rRes.json();
  assert.equal(rBody.status, 'ready');
  assert.equal(rBody.scope, 'stateless-workshop');
  assert.equal(rBody.hostedAuth, 'not-checked');
  assert.equal(rBody.persistentRunner, 'not-hosted');
  assert.equal(rBody.sourceRevision, sha);
  assert.equal(rBody.revisionOrigin, 'vercel-git');
  assert.equal(rBody.checks.disposableStorage, 'passed');
  assert.equal((await readyMod.fetch(new Request('https://candidate.example/api/ready', { method: 'POST' }))).status, 405);

  // 4. Compare handler — valid, duplicate, malformed, oversized, missing CT, bad Content-Length, cross-origin
  const metaRes = await compareMod.fetch(new Request('https://candidate.example/api/compare'));
  assert.equal(metaRes.status, 200);
  const metadata = await metaRes.json();
  const reqId = randomUUID();
  const validPayload = await createJudgeRequest({ ...judgeDefaults, withhold: false }, metadata, reqId, 1);

  const run1 = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(validPayload)
  }));
  assert.equal(run1.status, 200);
  assert.equal(run1.headers.get('cache-control'), 'no-store');
  assert.equal(run1.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(run1.headers.get('x-frame-options'), 'DENY');
  assert.equal(run1.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  const body1 = await run1.json();
  await validateJudgeResponse(body1, validPayload, metadata);
  assert.equal(body1.comparison.finding, 'Regression');

  // Duplicate request with identical requestId executes statelessly with a distinct comparisonId
  const run2 = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(validPayload)
  }));
  assert.equal(run2.status, 200);
  const body2 = await run2.json();
  assert.notEqual(body2.comparisonId, body1.comparisonId);

  const malformed = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{bad'
  }));
  assert.equal(malformed.status, 400);
  const malformedText = await malformed.text();
  assert.doesNotMatch(malformedText, /\bat\s+[^\s]+:\d+:\d+|DATABASE_URL|POSTGRES_URL/);

  const missingCt = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'POST',
    body: '{}'
  }));
  assert.equal(missingCt.status, 415);

  const oversized = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pad: 'x'.repeat(9000) })
  }));
  assert.equal(oversized.status, 413);

  const badLength = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': 'not-a-number' },
    body: '{}'
  }));
  assert.equal(badLength.status, 400);

  const crossOrigin = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://attacker.invalid' },
    body: '{}'
  }));
  assert.equal(crossOrigin.status, 403);

  const disallowed = await compareMod.fetch(new Request('https://candidate.example/api/compare', {
    method: 'DELETE'
  }));
  assert.equal(disallowed.status, 405);
  assert.equal(disallowed.headers.get('allow'), 'GET, POST');
});

test('scripts/serve-judge.mjs preserves multiple Set-Cookie headers and avoids HSTS on loopback HTTP (B65-ADV-01, B65-ADV-05)', () => {
  const source = readFileSync(join(root, 'scripts/serve-judge.mjs'), 'utf8');
  assert.doesNotMatch(source, /Object\.fromEntries\(answer\.headers\)/);
  assert.match(source, /function headersToNode\(headers\)/);
  assert.match(source, /headers\.getSetCookie\(\)/);
  assert.match(source, /res\.writeHead\(answer\.status,headersToNode\(answer\.headers\)\)/);
  assert.doesNotMatch(source, /strict-transport-security/i, 'loopback HTTP preview must not send HSTS');
  assert.match(source, /'content-security-policy':LOCAL_CSP/);
});

test('smoke-candidate-revision.mjs refuses --with-compare on protected deployments', async () => {
  for (const host of ['https://aftertheclick.vercel.app', 'https://aftertheclick-next.vercel.app']) {
    let err;
    try {
      await execFileAsync(process.execPath, [smokeScript, host, '--with-compare']);
    } catch (error) {
      err = error;
    }
    assert.equal(err?.code, 2, `${host} must be refused with exit code 2`);
    assert.match(err?.stderr ?? '', /protected host/i);
  }
});

test('smoke-candidate-revision.mjs validates pass, SSO redirect, revision mismatch, unavailable revision, and leak detection', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-smoke-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sha = 'c'.repeat(40);
  const html = '<!doctype html><html><body><script type="module" src="/app.js"></script></body></html>';
  writeFileSync(join(dir, 'index.html'), html);
  writeFileSync(join(dir, 'app.js'), 'console.log("ok");');
  const { default: compareMod } = await import(pathToFileURL(join(root, 'api/compare.ts')).href);
  const { default: versionMod } = await import(pathToFileURL(join(root, 'api/version.ts')).href);
  const { default: healthMod } = await import(pathToFileURL(join(root, 'api/health.ts')).href);
  const { default: readyMod } = await import(pathToFileURL(join(root, 'api/ready.ts')).href);

  const restoreEnv = clearEnv();
  t.after(restoreEnv);
  process.env.VERCEL = '1';
  process.env.VERCEL_GIT_COMMIT_SHA = sha;

  let mode = 'normal';
  const manifest = writeFrontendManifest(dir, { sourceRevision: sha, revisionOrigin: 'vercel-git' });
  const manifestText = JSON.stringify(manifest);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const sec = {
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'strict-origin-when-cross-origin'
    };
    if (mode === 'sso-redirect' && url.pathname === '/') {
      res.writeHead(302, { location: 'https://vercel.com/login' });
      res.end();
      return;
    }
    if (mode === 'leak' && url.pathname === '/') {
      res.writeHead(200, { ...sec, 'content-type': 'text/html; charset=utf-8' });
      res.end(html + '<!-- postgres://user:pass@host/db -->');
      return;
    }
    if (url.pathname === '/') {
      res.writeHead(200, { ...sec, 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (url.pathname === '/atc-build-manifest.json') {
      const payload = mode === 'mismatch'
        ? JSON.stringify({ ...manifest, sourceRevision: 'd'.repeat(40) })
        : mode === 'unavailable'
          ? JSON.stringify({ ...manifest, sourceRevision: null, revisionOrigin: 'unavailable' })
          : manifestText;
      res.writeHead(200, { ...sec, 'cache-control': 'no-store', 'content-type': 'application/json' });
      res.end(payload);
      return;
    }
    const map = new Map([
      ['/api/version', versionMod],
      ['/api/health', healthMod],
      ['/api/ready', readyMod],
      ['/api/compare', compareMod]
    ]);
    const handler = map.get(url.pathname);
    if (!handler) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const response = await handler.fetch(new Request(`http://127.0.0.1:${server.address().port}${url.pathname}`, {
      method: req.method,
      headers: req.headers,
      ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body })
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;

  // Pass case with --expected-sha and --with-compare
  const pass = await execFileAsync(process.execPath, [smokeScript, origin, '--expected-sha', sha, '--with-compare']);
  const passReceipt = JSON.parse(pass.stdout);
  assert.equal(passReceipt.status, 'passed');
  assert.equal(passReceipt.checks.compare.finding, 'Regression');
  assert.match(passReceipt.checks.compare.comparisonId ?? '', /^[0-9a-f-]{36}$/i);

  // SSO redirect fails
  mode = 'sso-redirect';
  await assert.rejects(execFileAsync(process.execPath, [smokeScript, origin, '--expected-sha', sha]), error => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /root:unexpected-redirect:302/);
    return true;
  });

  // Revision mismatch fails
  mode = 'mismatch';
  await assert.rejects(execFileAsync(process.execPath, [smokeScript, origin, '--expected-sha', sha]), error => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /revision:mismatch/);
    return true;
  });

  // Secret leak fails
  mode = 'leak';
  await assert.rejects(execFileAsync(process.execPath, [smokeScript, origin, '--expected-sha', sha]), error => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /leak:postgres-uri:root/);
    return true;
  });

  // Unavailable revision fails unless explicitly allowed
  mode = 'unavailable';
  delete process.env.VERCEL_GIT_COMMIT_SHA;
  await assert.rejects(execFileAsync(process.execPath, [smokeScript, origin]), error => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /revision:unavailable/);
    return true;
  });
  const allowed = await execFileAsync(process.execPath, [smokeScript, origin, '--allow-unavailable-revision']);
  assert.equal(JSON.parse(allowed.stdout).status, 'passed');
});
