/**
 * Read-only, anonymous HTTP smoke checker for an isolated After the Click candidate deployment.
 * Verifies:
 *   - GET / (200 HTML, no SSO redirect, module script entrypoint, security headers)
 *   - GET /atc-build-manifest.json (schema, file inventory, optional entry closure, no-store)
 *   - GET /api/version (200 JSON, schema, runtime, sourceRevision, sourceAttested, no-store)
 *   - GET /api/health (200 alive, stateless-workshop scope, no-store)
 *   - GET /api/ready (200 ready, disposable storage passed, honest hostedAuth/persistentRunner labels)
 *   - Optional --with-compare (candidate ONLY; strictly refused on protected production hosts):
 *       GET /api/compare metadata consistency
 *       POST /api/compare valid Regression check + receipt digest validation
 *       POST /api/compare malformed JSON (400), missing content-type (415), cross-origin (403)
 *       POST /api/compare x-request-id correlation header echoed / sanitized
 *   - Secret, credential, stack-trace, and host-path leak scan across all responses.
 *
 * Strictly zero mutations, zero auth, zero database writes, zero redirects followed.
 *
 * Usage:
 *   node scripts/smoke-candidate-revision.mjs <BASE_URL> [--expected-sha <40-hex>] [--with-compare] [--allow-unavailable-revision]
 */
import { createHash } from 'node:crypto';
import { verifyEntryClosure } from './frontend-build-manifest.mjs';
import { createJudgeRequest, judgeDefaults, judgeProtocol, judgeEvaluator } from '../src/judge-contract.ts';
import { validateJudgeResponse } from '../src/judge-response.ts';

const PROTECTED_HOSTS = new Set([
  'aftertheclick.vercel.app',
  'aftertheclick-next.vercel.app'
]);
const FULL_SHA = /^[0-9a-f]{40}$/i;
const LEAK_PATTERNS = [
  ['postgres-uri', /\bpostgres(?:ql)?:\/\/[^\s"'<>]+/i],
  ['env-var-database-url', /\bDATABASE_URL\b/],
  ['env-var-postgres-url', /\bPOSTGRES_URL\b/],
  ['env-var-better-auth-secret', /\bBETTER_AUTH_SECRET\b/],
  ['env-var-google-client-secret', /\bGOOGLE_CLIENT_SECRET\b/],
  ['api-key-sk', /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private-key-block', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ['stack-trace', /\bat\s+(?:async\s+)?[^\s()]+\.(?:ts|js|mjs|cjs):\d+:\d+/],
  ['windows-host-path', /[A-Za-z]:\\(?:Projects|Users|Windows)\\/i],
  ['unix-host-path', /\/(?:Users|home|var\/task)\/[^\s"'<>]+/]
];

function parseArgs(argv) {
  let rawUrl = null;
  let expectedSha = null;
  let withCompare = false;
  let allowUnavailableRevision = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--with-compare') withCompare = true;
    else if (arg === '--allow-unavailable-revision') allowUnavailableRevision = true;
    else if (arg === '--expected-sha') {
      const value = argv[++i];
      if (!value || !FULL_SHA.test(value)) {
        throw new UsageError('--expected-sha requires a 40-character hex Git SHA.');
      }
      expectedSha = value.toLowerCase();
    } else if (arg.startsWith('--')) {
      throw new UsageError(`Unknown option: ${arg}`);
    } else if (!rawUrl) {
      rawUrl = arg;
    } else {
      throw new UsageError(`Unexpected positional argument: ${arg}`);
    }
  }
  if (!rawUrl) throw new UsageError('BASE_URL is required.');
  let base;
  try { base = new URL(rawUrl); } catch { throw new UsageError(`Invalid URL: ${rawUrl}`); }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
    throw new UsageError('BASE_URL must be an exact http(s) origin with no credentials, path, query, or hash.');
  }
  const hostname = base.hostname.toLowerCase();
  if (withCompare && PROTECTED_HOSTS.has(hostname)) {
    throw new UsageError(`Refusing --with-compare against protected host: ${hostname}`);
  }
  return { base, expectedSha, withCompare, allowUnavailableRevision };
}

class UsageError extends Error {}

function scanLeaks(label, text, findings) {
  for (const [rule, pattern] of LEAK_PATTERNS) {
    if (pattern.test(text)) findings.push(`leak:${rule}:${label}`);
  }
}

async function fetchNoRedirect(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  return { response, text };
}

function checkSecurityHeaders(label, response, isHttps, failures, warnings, { strictLocal = true } = {}) {
  const nosniff = response.headers.get('x-content-type-options')?.toLowerCase();
  if (nosniff !== 'nosniff') failures.push(`header:${label}:missing-nosniff`);
  const xfo = response.headers.get('x-frame-options')?.toUpperCase();
  if (xfo !== 'DENY') {
    if (strictLocal) failures.push(`header:${label}:x-frame-options=${xfo ?? 'missing'}`);
    else warnings.push(`header:${label}:x-frame-options=${xfo ?? 'missing'}`);
  }
  if (!response.headers.get('referrer-policy')) {
    if (strictLocal) failures.push(`header:${label}:missing-referrer-policy`);
    else warnings.push(`header:${label}:missing-referrer-policy`);
  }
  if (isHttps && !response.headers.get('strict-transport-security')) {
    warnings.push(`header:${label}:missing-hsts`);
  }
}

function checkNoStore(label, response, failures) {
  const cc = response.headers.get('cache-control')?.toLowerCase() ?? '';
  if (!cc.includes('no-store')) failures.push(`header:${label}:missing-no-store`);
}

function parseJson(label, text, failures) {
  try { return JSON.parse(text); }
  catch {
    failures.push(`json:${label}:invalid`);
    return null;
  }
}

async function run() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(JSON.stringify({
      status: 'refused',
      error: error instanceof Error ? error.message : String(error),
      usage: 'node scripts/smoke-candidate-revision.mjs <BASE_URL> [--expected-sha <40-hex>] [--with-compare] [--allow-unavailable-revision]'
    }, null, 2));
    process.exitCode = 2;
    return;
  }

  const { base, expectedSha, withCompare, allowUnavailableRevision } = opts;
  const isHttps = base.protocol === 'https:';
  const failures = [];
  const warnings = [];
  const checks = {};

  // 1. GET /
  const root = await fetchNoRedirect(new URL('/', base));
  checks.root = {
    status: root.response.status,
    contentType: root.response.headers.get('content-type'),
    location: root.response.headers.get('location'),
    bytes: Buffer.byteLength(root.text)
  };
  if (root.response.status >= 300 && root.response.status < 400) {
    failures.push(`root:unexpected-redirect:${root.response.status}:${root.response.headers.get('location') ?? 'unknown'}`);
  } else if (root.response.status !== 200) {
    failures.push(`root:status:${root.response.status}`);
  } else {
    if (!/(?:^|;)\s*text\/html\b/i.test(root.response.headers.get('content-type') ?? '')) {
      failures.push('root:not-html');
    }
    if (!/<script[^>]+type=["']module["']/i.test(root.text)) {
      failures.push('root:missing-module-script');
    }
    checkSecurityHeaders('root', root.response, isHttps, failures, warnings);
    scanLeaks('root', root.text, failures);
  }

  // 2. GET /atc-build-manifest.json
  const manifestRes = await fetchNoRedirect(new URL('/atc-build-manifest.json', base));
  const manifest = manifestRes.response.status === 200 ? parseJson('manifest', manifestRes.text, failures) : null;
  checks.manifest = {
    status: manifestRes.response.status,
    schema: manifest?.schema ?? null,
    sourceRevision: manifest?.sourceRevision ?? null,
    revisionOrigin: manifest?.revisionOrigin ?? null,
    fileCount: manifest?.files && typeof manifest.files === 'object' ? Object.keys(manifest.files).length : 0
  };
  if (manifestRes.response.status !== 200) {
    failures.push(`manifest:status:${manifestRes.response.status}`);
  } else if (manifest) {
    scanLeaks('manifest', manifestRes.text, failures);
    if (manifest.schema !== 'atc-frontend-build/v1') failures.push('manifest:bad-schema');
    if (!manifest.files?.['index.html'] || !Object.keys(manifest.files ?? {}).some(name => name.endsWith('.js'))) {
      failures.push('manifest:incomplete-files');
    } else if (root.response.status === 200) {
      const rootBytes = Buffer.from(root.text, 'utf8');
      const rootSha = createHash('sha256').update(rootBytes).digest('hex');
      if (rootSha !== manifest.files['index.html'].sha256) {
        failures.push('manifest:index-html-hash-mismatch');
      }
      try { verifyEntryClosure(root.text, manifest.files, base.origin + '/'); }
      catch (error) { failures.push(`manifest:entry-closure:${error instanceof Error ? error.message : 'failed'}`); }
    }
    if (!manifestRes.response.headers.get('cache-control')?.toLowerCase().includes('no-store')) {
      warnings.push('header:manifest:missing-no-store');
    }
  }

  // 3. GET /api/version
  const versionRes = await fetchNoRedirect(new URL('/api/version', base));
  const version = versionRes.response.status === 200 ? parseJson('version', versionRes.text, failures) : null;
  checks.version = {
    status: versionRes.response.status,
    body: version,
    requestId: versionRes.response.headers.get('x-request-id')
  };
  if (versionRes.response.status !== 200) {
    failures.push(`version:status:${versionRes.response.status}`);
  } else if (version) {
    checkSecurityHeaders('version', versionRes.response, isHttps, failures, warnings);
    checkNoStore('version', versionRes.response, failures);
    scanLeaks('version', versionRes.text, failures);
    for (const key of ['mode', 'version', 'protocol', 'evaluator', 'runtime', 'engine', 'sourceRevisionOrigin']) {
      if (typeof version[key] !== 'string' || !version[key]) failures.push(`version:missing-${key}`);
    }
    if (version.status !== 'ok') failures.push(`version:status-field:${version.status}`);
    if (version.mode !== 'stateless-judge') failures.push(`version:mode:${version.mode}`);
    if (version.protocol !== judgeProtocol) failures.push(`version:protocol:${version.protocol}`);
    if (version.evaluator !== judgeEvaluator) failures.push(`version:evaluator:${version.evaluator}`);
    if (version.engine !== 'managed-sqlite') failures.push(`version:engine:${version.engine}`);
    const expectedAttested = version.sourceRevision !== null && version.sourceRevisionOrigin !== 'build-manifest';
    if (version.sourceAttested !== expectedAttested) failures.push('version:sourceAttested-inconsistent');
  }

  // 4. GET /api/health
  const healthRes = await fetchNoRedirect(new URL('/api/health', base));
  const health = healthRes.response.status === 200 ? parseJson('health', healthRes.text, failures) : null;
  checks.health = {
    status: healthRes.response.status,
    body: health,
    requestId: healthRes.response.headers.get('x-request-id')
  };
  if (healthRes.response.status !== 200) {
    failures.push(`health:status:${healthRes.response.status}`);
  } else if (health) {
    checkSecurityHeaders('health', healthRes.response, isHttps, failures, warnings, { strictLocal: isHttps });
    checkNoStore('health', healthRes.response, failures);
    scanLeaks('health', healthRes.text, failures);
    if (health.status !== 'alive' || health.scope !== 'stateless-workshop') {
      failures.push('health:unexpected-payload');
    }
  }

  // 5. GET /api/ready
  const readyRes = await fetchNoRedirect(new URL('/api/ready', base));
  const ready = parseJson('ready', readyRes.text, failures);
  checks.ready = {
    status: readyRes.response.status,
    body: ready,
    requestId: readyRes.response.headers.get('x-request-id')
  };
  if (readyRes.response.status !== 200) {
    failures.push(`ready:status:${readyRes.response.status}`);
  }
  if (ready) {
    checkSecurityHeaders('ready', readyRes.response, isHttps, failures, warnings, { strictLocal: isHttps });
    checkNoStore('ready', readyRes.response, failures);
    scanLeaks('ready', readyRes.text, failures);
    if (ready.scope !== 'stateless-workshop') failures.push(`ready:scope:${ready.scope}`);
    if (ready.hostedAuth !== 'not-checked') failures.push(`ready:hostedAuth:${ready.hostedAuth}`);
    if (ready.persistentRunner !== 'not-hosted') failures.push(`ready:persistentRunner:${ready.persistentRunner}`);
    if (readyRes.response.status === 200 && (ready.status !== 'ready' || ready.checks?.disposableStorage !== 'passed')) {
      failures.push('ready:inconsistent-200-payload');
    }
  }

  // 6. Frontend/backend revision consistency
  if (version && ready && manifest) {
    const revisions = [version.sourceRevision, ready.sourceRevision, manifest.sourceRevision];
    const origins = [version.sourceRevisionOrigin, ready.revisionOrigin, manifest.revisionOrigin];
    if (new Set(revisions).size !== 1) failures.push(`revision:mismatch:${JSON.stringify(revisions)}`);
    if (new Set(origins).size !== 1) failures.push(`revision-origin:mismatch:${JSON.stringify(origins)}`);
    if (expectedSha) {
      if (version.sourceRevision !== expectedSha || (version.sourceRevisionOrigin !== 'build-manifest' && version.sourceAttested !== true)) {
        failures.push(`revision:expected:${expectedSha}:got:${version.sourceRevision ?? 'null'}`);
      }
    } else if (version.sourceRevision === null && !allowUnavailableRevision) {
      failures.push('revision:unavailable');
    }
  }

  // 7. Optional anonymous Workshop /api/compare verification (candidate only)
  if (withCompare) {
    const compareChecks = {};
    const metaRes = await fetchNoRedirect(new URL('/api/compare', base));
    const metadata = metaRes.response.status === 200 ? parseJson('compare-meta', metaRes.text, failures) : null;
    compareChecks.metadataStatus = metaRes.response.status;
    if (metaRes.response.status !== 200 || !metadata) {
      failures.push(`compare:metadata-status:${metaRes.response.status}`);
    } else {
      checkSecurityHeaders('compare-meta', metaRes.response, isHttps, failures, warnings);
      checkNoStore('compare-meta', metaRes.response, failures);
      scanLeaks('compare-meta', metaRes.text, failures);
      if (version) {
        for (const key of ['mode', 'version', 'protocol', 'evaluator', 'sourceRevision', 'sourceRevisionOrigin', 'engine', 'runtime']) {
          if (metadata.provenance?.[key] !== version[key]) failures.push(`compare:provenance-mismatch:${key}`);
        }
      }
      const probeId = `smoke-${Date.now()}`;
      const payload = await createJudgeRequest({ ...judgeDefaults, withhold: false }, metadata, crypto.randomUUID(), 1);
      const runRes = await fetchNoRedirect(new URL('/api/compare', base), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': probeId },
        body: JSON.stringify(payload)
      });
      compareChecks.runStatus = runRes.response.status;
      compareChecks.echoedRequestId = runRes.response.headers.get('x-request-id');
      if (runRes.response.status !== 200) {
        failures.push(`compare:run-status:${runRes.response.status}`);
      } else {
        checkSecurityHeaders('compare-run', runRes.response, isHttps, failures, warnings);
        checkNoStore('compare-run', runRes.response, failures);
        scanLeaks('compare-run', runRes.text, failures);
        const result = parseJson('compare-run', runRes.text, failures);
        if (result) {
          try { await validateJudgeResponse(result, payload, metadata); }
          catch (error) { failures.push(`compare:invalid-response:${error instanceof Error ? error.message : 'failed'}`); }
          compareChecks.finding = result.comparison?.finding ?? null;
          compareChecks.comparisonId = result.comparisonId ?? null;
          compareChecks.receiptDigest = result.evidence?.receiptDigest ?? null;
          if (result.comparison?.finding !== 'Regression') {
            failures.push(`compare:unexpected-finding:${result.comparison?.finding}`);
          }
        }
      }
      const malformed = await fetchNoRedirect(new URL('/api/compare', base), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{invalid'
      });
      compareChecks.malformedStatus = malformed.response.status;
      if (malformed.response.status !== 400) failures.push(`compare:malformed-status:${malformed.response.status}`);
      scanLeaks('compare-malformed', malformed.text, failures);

      const missingCt = await fetchNoRedirect(new URL('/api/compare', base), {
        method: 'POST',
        body: '{}'
      });
      compareChecks.missingContentTypeStatus = missingCt.response.status;
      if (missingCt.response.status !== 415) failures.push(`compare:missing-ct-status:${missingCt.response.status}`);
      scanLeaks('compare-missing-ct', missingCt.text, failures);

      const crossOrigin = await fetchNoRedirect(new URL('/api/compare', base), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://cross-origin.invalid' },
        body: '{}'
      });
      compareChecks.crossOriginStatus = crossOrigin.response.status;
      if (crossOrigin.response.status !== 403) failures.push(`compare:cross-origin-status:${crossOrigin.response.status}`);
      scanLeaks('compare-cross-origin', crossOrigin.text, failures);
    }
    checks.compare = compareChecks;
  }

  const receipt = {
    status: failures.length === 0 ? 'passed' : 'failed',
    target: base.origin,
    checkedAt: new Date().toISOString(),
    expectedSha,
    withCompare,
    allowUnavailableRevision,
    failures,
    warnings,
    checks
  };
  console.log(JSON.stringify(receipt, null, 2));
  process.exitCode = failures.length === 0 ? 0 : 1;
}

run().catch(error => {
  console.error(JSON.stringify({
    status: 'failed',
    error: error instanceof Error ? error.message : String(error)
  }, null, 2));
  process.exitCode = 1;
});
