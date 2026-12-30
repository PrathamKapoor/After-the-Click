import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateReleaseIdentity } from '../scripts/generate-release-identity.mjs';
import { buildSourceIdentity } from '../scripts/frontend-build-manifest.mjs';
import { judgeProvenance } from '../src/judge-stateless.ts';

const validSha = 'a'.repeat(40);
const validTree = 'b'.repeat(40);
const validHash = 'c'.repeat(64);

test('validateReleaseIdentity accepts honest non-attested manifest and rejects tampering', () => {
  const ok = validateReleaseIdentity({
    schema: 'atc-release-identity/v1',
    identityKind: 'build-manifest',
    externalAttestation: false,
    sourceRevision: validSha,
    sourceTree: validTree,
    lockfileSha256: validHash,
    judgeLockfileSha256: validHash,
    builtAt: '2026-12-31T00:00:00.000Z'
  });
  assert.ok(ok);
  assert.equal(ok.sourceRevision, validSha);
  assert.equal(ok.externalAttestation, false);

  // Negative controls
  assert.equal(validateReleaseIdentity({ schema: 'wrong', externalAttestation: false, sourceRevision: validSha, sourceTree: validTree, lockfileSha256: validHash, judgeLockfileSha256: validHash }), null);
  assert.equal(validateReleaseIdentity({ schema: 'atc-release-identity/v1', externalAttestation: true, sourceRevision: validSha, sourceTree: validTree, lockfileSha256: validHash, judgeLockfileSha256: validHash }), null);
  assert.equal(validateReleaseIdentity({ schema: 'atc-release-identity/v1', externalAttestation: false, sourceRevision: 'not-a-sha', sourceTree: validTree, lockfileSha256: validHash, judgeLockfileSha256: validHash }), null);
  assert.equal(validateReleaseIdentity({ schema: 'atc-release-identity/v1', externalAttestation: false, sourceRevision: validSha, sourceTree: validTree, lockfileSha256: 'short', judgeLockfileSha256: validHash }), null);
  assert.equal(validateReleaseIdentity(null), null);
});

test('frontend buildSourceIdentity prioritizes vercel-git, falls back to valid build-manifest, rejects corrupt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-b651-id-'));
  try {
    const srcDir = join(dir, 'src');
    writeFileSync(join(dir, 'dummy.txt'), 'x');
    // Missing manifest -> unavailable on VERCEL=1 without VERCEL_GIT_COMMIT_SHA
    assert.deepEqual(buildSourceIdentity({ VERCEL: '1' }, dir), { sourceRevision: null, revisionOrigin: 'unavailable' });
    // Provider-reported vercel-git always wins
    assert.deepEqual(buildSourceIdentity({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: validSha }, dir), { sourceRevision: validSha, revisionOrigin: 'vercel-git' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('frontend buildSourceIdentity reads valid build-manifest when VERCEL_GIT_COMMIT_SHA is absent', async () => {
  const { mkdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'atc-b651-id2-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/generated-release-identity.json'), JSON.stringify({
      schema: 'atc-release-identity/v1',
      externalAttestation: false,
      sourceRevision: validSha,
      sourceTree: validTree,
      lockfileSha256: validHash,
      judgeLockfileSha256: validHash
    }));
    const res = buildSourceIdentity({ VERCEL: '1' }, dir);
    assert.deepEqual(res, { sourceRevision: validSha, sourceTree: validTree, revisionOrigin: 'build-manifest' });

    // Refuses externalAttestation: true spoof
    writeFileSync(join(dir, 'src/generated-release-identity.json'), JSON.stringify({
      schema: 'atc-release-identity/v1',
      externalAttestation: true,
      sourceRevision: validSha,
      sourceTree: validTree
    }));
    assert.deepEqual(buildSourceIdentity({ VERCEL: '1' }, dir), { sourceRevision: null, revisionOrigin: 'unavailable' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('judgeProvenance keeps vercel-git authoritative and ignores ATC_SOURCE_REVISION on VERCEL=1', () => {
  const pVercel = judgeProvenance({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: validSha, ATC_SOURCE_REVISION: 'd'.repeat(40) });
  assert.equal(pVercel.sourceRevision, validSha);
  assert.equal(pVercel.sourceRevisionOrigin, 'vercel-git');
  const pUnset = judgeProvenance({ VERCEL: '1', ATC_SOURCE_REVISION: 'd'.repeat(40) });
  assert.equal(pUnset.sourceRevision, null);
  assert.equal(pUnset.sourceRevisionOrigin, 'unavailable');
});
