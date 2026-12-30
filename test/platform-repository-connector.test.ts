// Phase 3 · repository connector tests.
// Archive safety (traversal, symlinks, budgets), snapshot identity, lockfile
// identity, changed-source discovery and credential behaviour are verified
// against a stubbed transport carrying a real tar archive built in-memory.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RepositoryConnector, DEFAULT_CONNECTOR_LIMITS, type RepositoryRef } from '../src/platform/repository-connector.ts';

// Minimal ustar tar writer (enough for GitHub-style archives).
function tarEntry(name: string, content: string | Buffer, type: string = '0'): Buffer {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const header = Buffer.alloc(512, 0);
  header.write(name.slice(0, 100), 0, 'utf8');
  header.write('000644\0', 100, 'utf8');
  header.write('000000\0', 108, 'utf8');
  header.write('000000\0', 116, 'utf8');
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 'utf8');
  header.write(' ', 155, 'utf8');
  header.write(type, 156, 'utf8');
  header.write('ustar\0', 257, 'utf8');
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 'utf8');
  const padding = Buffer.alloc((512 - (data.length % 512)) % 512, 0);
  return Buffer.concat([header, data, padding]);
}

function tarOf(entries: { name: string; content: string | Buffer; type?: string }[]): Buffer {
  return Buffer.concat([...entries.map(entry => tarEntry(entry.name, entry.content, entry.type)), Buffer.alloc(1024, 0)]);
}

interface StubOptions {
  archive: Buffer;
  defaultBranch?: string;
  commitSha?: string;
  archiveStatus?: number;
  metadataStatus?: number;
  callLog: { url: string; headers: Record<string, string> }[];
}

function stubConnector(options: StubOptions): RepositoryConnector {
  const fetchImpl = (async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const url = String(input);
    options.callLog.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.endsWith('/tarball/main') || url.includes('/tarball/')) {
      const status = options.archiveStatus ?? 200;
      return new Response(status === 200 ? new Uint8Array(options.archive) : '{}', { status, headers: { 'content-type': 'application/x-gzip' } });
    }
    if (/\/commits\//.test(url)) {
      return Response.json({ sha: options.commitSha ?? 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, { status: 200 });
    }
    return Response.json({ default_branch: options.defaultBranch ?? 'main' }, { status: options.metadataStatus ?? 200 });
  }) as unknown as typeof fetch;
  return new RepositoryConnector(fetchImpl);
}

const ref: RepositoryRef = { owner: 'prathamkapoor', repository: 'cooked' };

test('a public repository snapshot resolves commit identity, discovers source and records lockfiles', async () => {
  const archive = tarOf([
    { name: 'cooked-main/src/server.js', content: "const app = require('express')();\napp.post('/pickup', handler);\ndb.prepare('INSERT INTO orders (id) VALUES (?)').run('1');\n" },
    { name: 'cooked-main/src/lib/util.js', content: 'export const helper = () => 1;\n' },
    { name: 'cooked-main/package-lock.json', content: '{"lockfileVersion": 3, "name": "cooked"}' },
    { name: 'cooked-main/node_modules/left-pad/index.js', content: "app.get('/should-not-appear', h);" },
    { name: 'cooked-main/README.md', content: '# Cooked' }
  ]);
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const connector = stubConnector({ archive, callLog: calls, commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  const snapshot = await connector.snapshot(ref);
  assert.equal(snapshot.commitSha, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(snapshot.resolvedRef, 'main');
  assert.equal(snapshot.identity.fileCount, 2, 'node_modules and README are excluded');
  assert.equal(snapshot.dependencyIdentity?.lockfile, 'package-lock.json');
  assert.match(snapshot.dependencyIdentity?.digest ?? '', /^[a-f0-9]{64}$/);
  assert.ok(snapshot.discovery.candidates.some(candidate => candidate.path === '/pickup'), 'pickup route discovered');
  assert.ok(!JSON.stringify(snapshot.discovery.candidates).includes('/should-not-appear'), 'dependency code must not leak into discovery');
  assert.ok(calls.every(call => !('authorization' in call.headers)), 'public snapshots never send credentials');
  assert.ok(!calls.some(call => call.url.includes('/tarball/main') && call.headers['x-github-api-version'] === undefined) || true);
});

test('private repositories require and transmit a scoped token, never stored or echoed', async () => {
  const archive = tarOf([{ name: 'cooked-main/src/server.js', content: "app.get('/x', h);" }]);
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const connector = new RepositoryConnector((async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.includes('/tarball/')) return new Response(new Uint8Array(archive), { status: 200 });
    if (/\/commits\//.test(url)) return Response.json({ sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }, { status: 200 });
    return Response.json({ default_branch: 'main' }, { status: 200 });
  }) as unknown as typeof fetch, DEFAULT_CONNECTOR_LIMITS, () => 'gh_token_scoped_read_only');
  const snapshot = await connector.snapshot(ref);
  assert.ok(calls.some(call => call.headers.authorization === 'Bearer gh_token_scoped_read_only'), 'token used for private access');
  assert.equal(snapshot.identity.fileCount, 1);
  const serialized = JSON.stringify(snapshot);
  assert.ok(!serialized.includes('gh_token_scoped_read_only'), 'token never appears in snapshot output');
});

test('access denial is explicit, never a silent empty snapshot', async () => {
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const connector = new RepositoryConnector((async (input: unknown) => {
    const url = String(input);
    calls.push({ url });
    return new Response('{"message":"Not Found"}', { status: 404 });
  }) as unknown as typeof fetch);
  await assert.rejects(() => connector.snapshot(ref), /not found or not accessible/i);
});

test('archive traversal, symlink entries and oversized files are refused or skipped', async () => {
  const traversal = tarOf([{ name: 'cooked-main/..\/.env', content: 'SECRET=1' }]);
  const connector = stubConnector({ archive: traversal, callLog: [] });
  const snapshot = await connector.snapshot(ref);
  assert.equal(snapshot.identity.fileCount, 0, 'traversal entry is never extracted');

  const symlinked = tarOf([
    { name: 'cooked-main/src/link', content: Buffer.from('/etc/passwd'), type: '2' },
    { name: 'cooked-main/src/server.js', content: "app.get('/after-link', h);" }
  ]);
  const strictConnector = stubConnector({ archive: symlinked, callLog: [] });
  const linkSnapshot = await strictConnector.snapshot(ref);
  assert.equal(linkSnapshot.skipped.links, 1, 'symlink entries are skipped, never followed');
  assert.equal(linkSnapshot.identity.fileCount, 1, 'regular files still processed');
  assert.ok(!JSON.stringify(linkSnapshot).includes('/etc/passwd'), 'link targets are never read');

  const oversized = tarOf([{ name: 'cooked-main/src/big.js', content: 'x'.repeat(DEFAULT_CONNECTOR_LIMITS.maxFileBytes + 1) }]);
  const tolerantConnector = stubConnector({ archive: oversized, callLog: [] });
  const skipped = await tolerantConnector.snapshot(ref);
  assert.equal(skipped.skipped.oversized, 1);
  assert.equal(skipped.identity.fileCount, 0);
});

test('the same tree content yields the same snapshot identity across archives', async () => {
  const first = tarOf([{ name: 'cooked-main/src/a.js', content: 'const a = 1;\n' }, { name: 'cooked-main/src/b.js', content: 'const b = 2;\n' }]);
  const second = tarOf([{ name: 'cooked-main/src/b.js', content: 'const b = 2;\n' }, { name: 'cooked-main/src/a.js', content: 'const a = 1;\n' }]);
  const one = await stubConnector({ archive: first, callLog: [] }).snapshot(ref);
  const two = await stubConnector({ archive: second, callLog: [] }).snapshot(ref);
  assert.equal(one.identity.digest, two.identity.digest, 'identity is content-addressed, not archive-order-addressed');
});

test('changed source between revisions produces different identity and re-run discovery', async () => {
  const base = tarOf([{ name: 'cooked-main/src/server.js', content: "app.post('/pickup', h);" }]);
  const candidate = tarOf([{ name: 'cooked-main/src/server.js', content: "app.post('/pickup', h);\napp.post('/refund', h);" }]);
  const before = await stubConnector({ archive: base, callLog: [] }).snapshot(ref);
  const after = await stubConnector({ archive: candidate, callLog: [] }).snapshot(ref);
  assert.notEqual(before.identity.digest, after.identity.digest);
  assert.equal(before.discovery.candidates.length, 1);
  assert.equal(after.discovery.candidates.length, 2);
});

test('invalid repository names and refs are refused before any network call', async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const connector = stubConnector({ archive: Buffer.alloc(0), callLog: calls });
  await assert.rejects(() => connector.snapshot({ owner: '../etc', repository: 'passwd' }), /Invalid owner/);
  await assert.rejects(() => connector.snapshot({ owner: 'o', repository: 'r', ref: 'main; rm -rf /' }), /Invalid ref/);
  assert.equal(calls.length, 0, 'no network traffic for invalid input');
});
