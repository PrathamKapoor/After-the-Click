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
      return Response.json({ sha: options.commitSha ?? 'abc123def4567890abcdef1234567890abcdef12' }, { status: 200 });
    }
    return Response.json({ default_branch: options.defaultBranch ?? 'main' }, { status: options.metadataStatus ?? 200 });
  }) as unknown as typeof fetch;
  return new RepositoryConnector(fetchImpl);
}

const ref: RepositoryRef = { owner: 'prathamkapoor', repository: 'cooked' };

test('archive selector is the resolved immutable SHA, not a moving ref',async()=>{
 const calls: {url:string;headers:Record<string,string>}[]=[]; const sha='a'.repeat(40);
 const connector=stubConnector({archive:tarOf([{name:'root/file.js',content:"app.get('/v2',h);"}]),callLog:calls,commitSha:sha});
 const result=await connector.snapshot({owner:'synthetic',repository:'test',ref:'main'});
 const archiveCall=calls.find(x=>x.url.includes('/tarball/'));
 console.log('REF',JSON.stringify({reported:result.commitSha,archiveURL:archiveCall?.url}));
 assert.ok(archiveCall?.url.endsWith(sha),'archive request must use resolved SHA to avoid inconsistent snapshot identity');
});
