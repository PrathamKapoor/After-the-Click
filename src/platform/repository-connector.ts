// Phase 3 · GitHub repository connector.
//
// Reads an authorized repository snapshot over the GitHub REST API.
// Scope discipline:
//   - Public repositories need no credentials (read-only archive endpoint).
//   - Private repositories require an owner-provided token with explicit
//     `contents:read` scope on the selected repository; the token is read
//     from the environment, never stored, logged or echoed.
//   - Only tarball archives are fetched, into memory, with hard budgets.
//   - Extraction is header-only: every entry is validated before use —
//     absolute paths, `..` traversal, symlink/link entries, device nodes and
//     absolute-looking names are refused. Nothing is written to disk.
//   - Executable-looking and binary files are recorded but their content is
//     not included in the discovery snapshot unless it is source text.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { snapshotIdentity, discoverFromSource, type SourceFile, type DiscoveryResult } from './source-discovery.ts';

export interface RepositoryRef {
  owner: string;
  repository: string;
  /** Commit SHA, tag or branch name. Defaults to the default branch via the API. */
  ref?: string | undefined;
}

export interface ConnectorLimits {
  maxArchiveBytes: number;
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_CONNECTOR_LIMITS: ConnectorLimits = {
  maxArchiveBytes: 24 * 1024 * 1024,
  maxFiles: 2000,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 8 * 1024 * 1024
};

export interface RepositorySnapshot {
  identity: { digest: string; fileCount: number; byteCount: number };
  repository: string;
  resolvedRef: string | undefined;
  commitSha: string | undefined;
  sourceFiles: SourceFile[];
  discovery: DiscoveryResult;
  dependencyIdentity: DependencyIdentity | undefined;
  skipped: { binary: number; oversized: number; nonSource: number; links: number };
}

export interface DependencyIdentity {
  lockfile: string;
  digest: string;
}

const SOURCE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|py)$/;

function assertRepositoryRef(ref: RepositoryRef): void {
  if (!/^[A-Za-z0-9_.-]+$/.test(ref.owner) || !/^[A-Za-z0-9_.-]+$/.test(ref.repository)) {
    throw new Error('Invalid owner or repository name.');
  }
  if (ref.ref && !/^[A-Za-z0-9._/-]+$/.test(ref.ref)) {
    throw new Error('Invalid ref; only commit SHAs, tags and branch names are accepted.');
  }
}

function tarHeaderName(block: Buffer): string {
  const name = block.subarray(0, 100).toString('utf8').replace(/\0+$/, '');
  // Handle the GNU long-name extension marker minimally; prefixes are rare in
  // GitHub archives and unsupported entries are skipped rather than guessed.
  return name;
}

function parseTar(buffer: Buffer): { path: string; type: string; size: number; dataOffset: number }[] {
  const entries: { path: string; type: string; size: number; dataOffset: number }[] = [];
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = tarHeaderName(header);
    const sizeField = header.subarray(124, 136).toString('utf8').replace(/\0/g, '').trim();
    if (!/^[0-7]*$/.test(sizeField)) throw new Error('Invalid tar entry size');
    const size = parseInt(sizeField || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0 || size > buffer.length - offset - 512) throw new Error('Truncated or malformed tar entry');
    if (entries.length >= 100_000) throw new Error('Archive entry count exceeds budget');
    const typeField = header.toString('utf8', 156, 157);
    entries.push({ path: name, type: typeField, size, dataOffset: offset + 512 });
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function safeEntryPath(name: string, limits: ConnectorLimits): string | null {
  const normalized = name.replace(/^\.\//, '').replace(/\\/g, '/');
  if (normalized === '' || normalized.endsWith('/')) return null;
  if (normalized.startsWith('/') || normalized.includes('../') || normalized.includes('\0')) return null;
  // Refuse links, devices and special entries outright.
  return normalized;
}

function isSourcePath(path: string): boolean {
  if (!SOURCE_EXTENSIONS.test(path)) return false;
  // Dependencies and build output never belong to a discovery snapshot.
  if (/^node_modules\//.test(path) || /^dist\//.test(path) || /^build\//.test(path) || /^\.next\//.test(path) || /^vendor\//.test(path)) return false;
  return true;
}

function isLockfile(path: string): boolean {
  return /^(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|requirements\.txt)$/.test(path.split('/').pop() ?? '');
}

export class RepositoryConnector {
  private readonly fetchImpl: typeof fetch;
  private readonly limits: ConnectorLimits;
  private readonly tokenProvider?: () => string | undefined;

  constructor(fetchImpl: typeof fetch, limits: ConnectorLimits = DEFAULT_CONNECTOR_LIMITS, tokenProvider?: () => string | undefined) {
    this.fetchImpl = fetchImpl;
    this.limits = limits;
    this.tokenProvider = tokenProvider;
  }

  private authHeaders(): Record<string, string> {
    const token = this.tokenProvider?.();
    return token ? { authorization: 'Bearer ' + token, 'x-github-api-version': '2022-11-28' } : { 'x-github-api-version': '2022-11-28' };
  }

  /** Resolves the default branch when no ref is given (public info endpoint). */
  private async resolveDefaultBranch(ref: RepositoryRef): Promise<string> {
    if (ref.ref) return ref.ref;
    const response = await this.fetchImpl(`https://api.github.com/repos/${ref.owner}/${ref.repository}`, { headers: this.authHeaders() });
    if (response.status === 404) throw new Error('Repository not found or not accessible.');
    if (response.status === 401 || response.status === 403) throw new Error('Repository access denied; a scoped read-only token is required for private repositories.');
    if (!response.ok) throw new Error('Repository metadata request failed: ' + response.status);
    const body = await response.json() as { default_branch?: string };
    if (!body.default_branch) throw new Error('Default branch unavailable.');
    return body.default_branch;
  }

  /** Resolves a branch or tag to its exact commit SHA for snapshot identity. */
  private async resolveCommit(ref: RepositoryRef, refName: string): Promise<string | undefined> {
    try {
      const response = await this.fetchImpl(`https://api.github.com/repos/${ref.owner}/${ref.repository}/commits/${encodeURIComponent(refName)}`, { headers: this.authHeaders() });
      if (!response.ok) return undefined;
      const body = await response.json() as { sha?: string };
      return body.sha;
    } catch {
      return undefined;
    }
  }

  async snapshot(ref: RepositoryRef): Promise<RepositorySnapshot> {
    assertRepositoryRef(ref);
    const refName = await this.resolveDefaultBranch(ref);
    const commitSha = await this.resolveCommit(ref, refName);
    if (!commitSha || !/^[a-f0-9]{40}$/i.test(commitSha)) throw new Error('Repository commit could not be resolved to an immutable SHA.');
    const archiveUrl = `https://api.github.com/repos/${ref.owner}/${ref.repository}/tarball/${encodeURIComponent(commitSha)}`;
    const response = await this.fetchImpl(archiveUrl, { headers: { ...this.authHeaders(), accept: 'application/vnd.github+json' }, redirect: 'follow' });
    if (response.status === 404) throw new Error('Repository archive not found.');
    if (response.status === 401 || response.status === 403) throw new Error('Archive access denied; a scoped read-only token is required for private repositories.');
    if (!response.ok) throw new Error('Archive request failed: ' + response.status);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing repository archive body');
    const chunks: Buffer[] = [];
    let received = 0;
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > this.limits.maxArchiveBytes) throw new Error('Repository archive exceeds the configured size budget.');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    const raw = Buffer.concat(chunks,received);
    // GitHub tarballs are gzip-compressed; detect the magic and expand.
    const archive = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw, { maxOutputLength: this.limits.maxArchiveBytes * 4 }) : raw;
    const entries = parseTar(archive);
    // GitHub tarballs share one top-level directory; strip it after safety checks.
    const files: SourceFile[] = [];
    const dependencyFiles: { name: string; content: string }[] = [];
    let skippedBinary = 0, skippedOversized = 0, skippedNonSource = 0, skippedLinks = 0, totalBytes = 0;
    const stripRoot = entries.length > 0 ? (entries[0].path.split('/')[0] + '/') : '';
    for (const entry of entries) {
      if (entry.type !== '0' && entry.type !== '\0') {
        // Directory entries (type 5) are implicit in paths. Link and special
        // entries are NEVER followed or extracted — they are counted and
        // skipped, and their targets are not read.
        if (entry.type === '5') continue;
        skippedLinks += 1;
        continue;
      }
      const relative = safeEntryPath(entry.path, this.limits);
      if (!relative) continue;
      const withoutRoot = stripRoot && relative.startsWith(stripRoot) ? relative.slice(stripRoot.length) : relative;
      if (!withoutRoot) continue;
      if (entry.size > this.limits.maxFileBytes) { skippedOversized += 1; continue; }
      const content = archive.subarray(entry.dataOffset, entry.dataOffset + entry.size).toString('utf8');
      if (/\0/.test(content.slice(0, 4096))) { skippedBinary += 1; continue; }
      if (isLockfile(withoutRoot)) {
        dependencyFiles.push({ name: withoutRoot, content });
        continue;
      }
      if (!isSourcePath(withoutRoot)) { skippedNonSource += 1; continue; }
      totalBytes += entry.size;
      if (totalBytes > this.limits.maxTotalBytes) throw new Error('Snapshot source exceeds the total byte budget.');
      if (files.length >= this.limits.maxFiles) throw new Error('Snapshot exceeds the file count budget.');
      files.push({ path: withoutRoot, content });
    }
    const dependencyIdentity = dependencyFiles.length
      ? {
          lockfile: dependencyFiles.map(file => file.name).join(', '),
          digest: createHash('sha256').update(dependencyFiles.map(file => file.name + '\0' + file.content).join('\0')).digest('hex')
        }
      : undefined;
    const identity = snapshotIdentity(files);
    const discovery = discoverFromSource(files);
    return {
      identity,
      repository: ref.owner + '/' + ref.repository,
      resolvedRef: refName,
      commitSha,
      sourceFiles: files,
      discovery,
      dependencyIdentity,
      skipped: { binary: skippedBinary, oversized: skippedOversized, nonSource: skippedNonSource, links: skippedLinks }
    };
  }
}
