// Phase 2 · independent discovery review.
//
// Adversarial fixtures + a precision/recall harness against manually
// established reference mappings. This suite explicitly documents the
// boundary between token/AST structural discovery and complete program
// analysis: cross-file bodies are NOT resolved, runtime registration is
// reported as inferred, and unsupported constructs are expected misses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverFromSource, type Candidate, type SourceFile } from '../src/platform/source-discovery.ts';

function routesOf(result: { candidates: Candidate[] }): string[] {
  return result.candidates.filter(candidate => candidate.kind === 'route').map(candidate => (candidate.method ?? '*') + ' ' + candidate.path);
}

test('nested express routers resolve their mount prefixes', () => {
  const app = "import express from 'express';\nconst app = express();\nimport { apiRouter } from './routes/api';\napp.use('/api/v1', apiRouter);\napp.get('/health', ok);\n";
  const routerFile = "import express from 'express';\nexport const apiRouter = express.Router();\napiRouter.get('/users', listUsers);\napiRouter.post('/users', createUser);\nconst nested = express.Router();\nnested.delete('/sessions/:id', destroySession);\napiRouter.use('/admin', nested);\n";
  const result = discoverFromSource([
    { path: 'src/app.ts', content: app },
    { path: 'src/routes/api.ts', content: routerFile }
  ]);
  const routes = routesOf(result);
  assert.ok(routes.includes('GET /health'), 'top-level route: ' + JSON.stringify(routes));
  assert.ok(routes.includes('GET /api/v1/users'), 'mounted router resolves its prefix: ' + JSON.stringify(routes));
  assert.ok(routes.includes('POST /api/v1/users'), 'mounted POST resolves its prefix');
  // The nested router IS mounted (apiRouter.use('/admin', nested) is in the
  // snapshot), so its full path resolves.
  const nestedRoute = result.candidates.find(candidate => candidate.path === '/admin/sessions/:id');
  assert.ok(nestedRoute, 'nested router route resolved through its own mount');
  assert.equal(nestedRoute?.classification, 'static');
});

test('a router mounted nowhere keeps its routes with an explicit unknown-mount note', () => {
  const orphan = "import express from 'express';\nexport const orphanRouter = express.Router();\norphanRouter.get('/orphaned', handler);\n";
  const result = discoverFromSource([{ path: 'orphan.ts', content: orphan }]);
  const orphanRoute = result.candidates.find(candidate => candidate.path === '/orphaned');
  assert.ok(orphanRoute, 'orphan router route still discovered');
  assert.match(orphanRoute?.detail ?? '', /mount path unknown/, 'the mount gap must be explicit, not hidden');
});

test('imported handlers are recorded as inferred bindings, not resolved bodies', () => {
  const handlerFile = "export async function createBooking(req, res) {\n  db.prepare('INSERT INTO bookings (id) VALUES (?)').run(req.body.id);\n  res.json({ ok: true });\n}\n";
  const appFile = "import { createBooking } from './handlers/bookings';\nconst app = require('express')();\napp.post('/bookings', createBooking);\n";
  const result = discoverFromSource([
    { path: 'src/handlers/bookings.ts', content: handlerFile },
    { path: 'src/app.js', content: appFile }
  ]);
  const route = result.candidates.find(candidate => candidate.kind === 'route' && candidate.path === '/bookings');
  assert.ok(route, 'route registration discovered');
  assert.equal(route?.classification, 'static', 'the registration itself is a static fact');
  assert.match(route?.detail ?? '', /delegates to handler binding createBooking/, 'the handler binding must be named with its resolution limit');
  // The handler file's own SQL effect is still discovered.
  assert.ok(result.candidates.some(candidate => candidate.kind === 'durable_effect' && candidate.file === 'src/handlers/bookings.ts'));
});

test('dynamically registered routes are classified inferred with unknown method when computed', () => {
  const source = "const app = require('express')();\nconst methods = ['get', 'post'];\nfor (const method of methods) {\n  app[method]('/dynamic-' + method, handler);\n}\n";
  const result = discoverFromSource([{ path: 'app.js', content: source }]);
  const dynamic = result.candidates.filter(candidate => candidate.engine === 'dynamic-registration');
  assert.equal(dynamic.length, 1, 'element-access registration recorded once');
  assert.equal(dynamic[0].classification, 'inferred');
  assert.equal(dynamic[0].method, undefined, 'computed method is not guessed');
  assert.match(dynamic[0].detail, /method computed at runtime/);
});

test('indirect client wrappers are inferred, not confused with server routes', () => {
  const source = "import axios from 'axios';\nconst api = axios.create({ baseURL: '/api' });\napi.post('/bookings', body);\nfetch('/api/session');\n";
  const result = discoverFromSource([{ path: 'client.ts', content: source }]);
  const wrapper = result.candidates.find(candidate => candidate.engine === 'client-wrapper');
  assert.ok(wrapper, 'wrapped client call discovered');
  assert.equal(wrapper?.classification, 'inferred');
  assert.equal(wrapper?.kind, 'client_call');
  const fetchCall = result.candidates.find(candidate => candidate.engine === 'fetch');
  assert.equal(fetchCall?.classification, 'static', 'direct fetch is a static structural fact');
});

test('transaction-scoped writes are recorded as inferred', () => {
  const source = "export async function handler() {\n  await db.transaction(async (tx) => {\n    await tx.insert(bookings).values(data);\n    await tx.delete(jobs);\n  });\n}\n";
  const result = discoverFromSource([{ path: 'service.ts', content: source }]);
  const txWrites = result.candidates.filter(candidate => candidate.engine === 'sql' && candidate.classification === 'inferred');
  assert.equal(txWrites.length, 2, 'insert + delete inside the transaction binding');
  assert.match(txWrites[0].detail, /transaction/);
});

test('minified single-line and malformed source never crash discovery', () => {
  const minified = "const a=require('express')();a.get('/m',h);db.prepare('INSERT INTO t VALUES (1)').run();";
  const malformed = "const app = express(\n  function broken( {{{\napp.post('/never', h);";
  const garbage = '\u0000\u0001\u0002 not even source \u0003';
  const result = discoverFromSource([
    { path: 'minified.js', content: minified },
    { path: 'broken.js', content: malformed },
    { path: 'garbage.txt', content: garbage }
  ]);
  assert.ok(result.candidates.some(candidate => candidate.path === '/m'), 'minified routes still discovered');
  // Malformed source must not produce a false route for the unreachable line.
  assert.ok(!result.candidates.some(candidate => candidate.path === '/never'), 'unreachable registration after parse break is not silently claimed');
});

test('next.js dynamic route segments and middleware are represented', () => {
  const dynamicRoute = "export async function GET(request, { params }) {\n  const { id } = await params;\n  return Response.json(await db.select().from(bookings));\n}\nexport async function DELETE(request, { params }) {\n  return Response.json({ ok: true });\n}\n";
  const result = discoverFromSource([{ path: 'app/bookings/[id]/route.ts', content: dynamicRoute }]);
  const routes = result.candidates.filter(candidate => candidate.kind === 'route');
  assert.equal(routes.length, 2);
  assert.ok(routes.every(route => route.engine === 'nextjs'));
  // The file path itself carries the dynamic segment.
  assert.ok(result.candidates.every(candidate => candidate.file.includes('[id]')));
});

test('precision and recall against reference mappings', () => {
  // Reference mapping established by manual inspection of the fixture below.
  const fixture: SourceFile[] = [
    { path: 'app.ts', content: "import {adminRouter} from './admin';\nconst app = require('express')();\napp.post('/bookings', create);\napp.get('/bookings', list);\napp.use('/admin', adminRouter);\n" },
    { path: 'admin.ts', content: "export const adminRouter = require('express').Router();\nadminRouter.post('/reset', reset);\nadminRouter.get('/stats', stats);\n" },
    { path: 'service.ts', content: "export async function create() {\n  db.prepare('INSERT INTO bookings (id) VALUES (?)').run('1');\n  prisma.auditLog.create({ data: {} });\n  queue.add('notify', {});\n  fetch('/api/audit');\n}\n" }
  ];
  const reference: { kind: string; where: string }[] = [
    { kind: 'route', where: 'POST /bookings' },
    { kind: 'route', where: 'GET /bookings' },
    { kind: 'route', where: 'POST /admin/reset' },
    { kind: 'route', where: 'GET /admin/stats' },
    { kind: 'durable_effect', where: 'bookings INSERT' },
    { kind: 'durable_effect', where: 'auditLog create' },
    { kind: 'queue_operation', where: 'notify add' },
    { kind: 'client_call', where: 'GET /api/audit' }
  ];
  const result = discoverFromSource(fixture);
  const found = new Set<string>();
  for (const candidate of result.candidates) {
    if (candidate.kind === 'route' && candidate.path) found.add(candidate.kind + ':' + (candidate.method ?? '*') + ' ' + candidate.path);
    if (candidate.kind === 'durable_effect' && /bookings/.test(candidate.detail) && candidate.method === 'INSERT') found.add('durable_effect:bookings INSERT');
    if (candidate.kind === 'durable_effect' && /auditLog/.test(candidate.detail)) found.add('durable_effect:auditLog create');
    if (candidate.kind === 'queue_operation') found.add('queue_operation:notify add');
    if (candidate.kind === 'client_call' && candidate.path === '/api/audit') found.add('client_call:GET /api/audit');
  }
  const matched = reference.filter(item => {
    if (item.kind === 'route') {
      const [method, path] = item.where.split(' ');
      return found.has('route:' + method + ' ' + path);
    }
    return found.has(item.kind + ':' + item.where);
  });
  const precision = result.candidates.length === 0 ? 0 : matched.length / result.candidates.length;
  const recall = reference.length === 0 ? 0 : matched.length / reference.length;
  assert.ok(precision >= 0.99, 'precision must be near-perfect on this fixture (no false positives tolerated), got ' + precision.toFixed(3) + ' with ' + result.candidates.length + ' candidates');
  assert.ok(recall >= 0.99, 'recall must capture every reference item on this fixture, got ' + recall.toFixed(3));
});

test('unsupported syntax is an expected, documented miss rather than a false positive', () => {
  // Route registered through a wrapper function the static analysis does not
  // model: discoverRoute('/wrapped', ...) — the reference mapping includes it
  // as a KNOWN miss for the lexer/AST pipeline until cross-symbol analysis.
  const source = "const app = require('express')();\nregisterRoute(app, '/wrapped', handler);\napp.get('/direct', handler);\n";
  const result = discoverFromSource([{ path: 'app.js', content: source }]);
  assert.ok(result.candidates.some(candidate => candidate.path === '/direct'));
  assert.ok(!result.candidates.some(candidate => candidate.path === '/wrapped'), 'wrapper-registered routes are documented misses (see discovery review)');
});

test('obfuscated identifiers do not create phantom durable effects', () => {
  const source = "const fake = {}; fake['prepare'] = null;\nconst x = fake['INSERT INTO phantom VALUES (1)'];\nrealDb.prepare('SELECT 1');\n";
  const result = discoverFromSource([{ path: 'obfuscated.js', content: source }]);
  const effects = result.candidates.filter(candidate => candidate.kind === 'durable_effect');
  assert.equal(effects.length, 1);
  assert.match(effects[0].detail, /select/i);
});
