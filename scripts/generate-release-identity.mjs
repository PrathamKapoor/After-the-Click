// Generates a clean-checkout build-time release identity manifest for CLI deployments
// that do not receive provider-reported Git metadata (VERCEL_GIT_COMMIT_SHA).
// Never represents itself as external attestation (externalAttestation: false).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const IDENTITY_FILE = 'src/generated-release-identity.json';
const SHA_RE = /^[0-9a-f]{40}$/i;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function validateReleaseIdentity(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.schema !== 'atc-release-identity/v1') return null;
  if (value.externalAttestation !== false) return null;
  if (typeof value.sourceRevision !== 'string' || !SHA_RE.test(value.sourceRevision)) return null;
  if (typeof value.sourceTree !== 'string' || !SHA_RE.test(value.sourceTree)) return null;
  if (typeof value.lockfileSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(value.lockfileSha256)) return null;
  if (typeof value.judgeLockfileSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(value.judgeLockfileSha256)) return null;
  return {
    sourceRevision: value.sourceRevision.toLowerCase(),
    sourceTree: value.sourceTree.toLowerCase(),
    lockfileSha256: value.lockfileSha256.toLowerCase(),
    judgeLockfileSha256: value.judgeLockfileSha256.toLowerCase(),
    builtAt: typeof value.builtAt === 'string' ? value.builtAt : null,
    externalAttestation: false
  };
}

export function generateReleaseIdentity(root, { outFile = resolve(root, IDENTITY_FILE), allowDirty = false } = {}) {
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const dirty = git(['status', '--porcelain', '--untracked-files=normal']);
  if (dirty && !allowDirty) {
    throw new Error('Refusing to generate release identity from a dirty working tree.');
  }
  const sourceRevision = git(['rev-parse', 'HEAD']).toLowerCase();
  const sourceTree = git(['rev-parse', 'HEAD^{tree}']).toLowerCase();
  if (!SHA_RE.test(sourceRevision) || !SHA_RE.test(sourceTree)) {
    throw new Error('Invalid Git commit or tree identity.');
  }
  const lockBytes = readFileSync(resolve(root, 'package-lock.json'));
  const judgeLockBytes = readFileSync(resolve(root, 'judge-web/package-lock.json'));
  const vercelBytes = existsSync(resolve(root, 'vercel.json')) ? readFileSync(resolve(root, 'vercel.json')) : Buffer.alloc(0);
  const lockfileSha256 = sha256(lockBytes);
  const judgeLockfileSha256 = sha256(judgeLockBytes);
  const inputDigest = sha256(Buffer.from(JSON.stringify({ sourceRevision, sourceTree, lockfileSha256, judgeLockfileSha256, vercelSha256: sha256(vercelBytes) })));
  const identity = {
    schema: 'atc-release-identity/v1',
    identityKind: 'build-manifest',
    externalAttestation: false,
    sourceRevision,
    sourceTree,
    lockfileSha256,
    judgeLockfileSha256,
    inputDigest,
    builtAt: new Date().toISOString()
  };
  writeFileSync(outFile, JSON.stringify(identity, null, 2) + '\n', 'utf8');
  return identity;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const target = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../', import.meta.url));
  const outArg = process.argv[3] ? resolve(process.argv[3]) : resolve(target, IDENTITY_FILE);
  const identity = generateReleaseIdentity(target, { outFile: outArg });
  console.log(JSON.stringify(identity, null, 2));
}
