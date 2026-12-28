import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const targets = {
  ui: ['public/app.js', 'Register control', "action('register',"],
  retryUI: ['public/app.js', 'Try Again control', "action('retry',"],
  route: ['src/server.ts', 'POST /register/{id}', "method === 'POST' && path.startsWith('/register/')"],
  intent: ['src/fixture.ts', 'RegistrationRun.submit', 'if (this.identity &&'],
  schedule: ['src/fixture.ts', 'RegistrationRun.submit', "if (this.schedule === 'saved')"],
  resume: ['src/fixture.ts', 'RegistrationRun.submit', "if (this.original === 'paused')"],
  timeout: ['src/fixture.ts', 'RegistrationRun.submit', 'return { status: 504'],
  processed: ['src/fixture.ts', 'RegistrationRun.submit', 'return { status: 200'],
  dedupe: ['src/fixture.ts', 'RegistrationRun.commit', 'const effectKey ='],
  transaction: ['src/fixture.ts', 'RegistrationRun.commit', "db.exec('COMMIT')"],
  rollback: ['src/fixture.ts', 'RegistrationRun.commit', "db.exec('ROLLBACK')"],
  configuration: ['src/contracts.ts', 'bundled manifests', 'const configuration ='],
  read: ['src/fixture.ts', 'RegistrationRun.evidence', 'SELECT id, effect, attempt FROM effects']
} as const;
type Target = keyof typeof targets;
type File = typeof targets[Target][0];
export type SourceReference = { file: File; symbol: string; start: number; end: number; digest: string;
  classification: 'VERIFIED' | 'INFERRED' };
const readSource = (file: File) => readFileSync(new URL('../' + file, import.meta.url),'utf8');
const revision = (body: string) => createHash('sha256').update(body.replaceAll('\r\n','\n')).digest('hex');

function locate(target: Target, classification: SourceReference['classification']): SourceReference | undefined {
  const [file,symbol,anchor] = targets[target];
  try {
    const body = snapshots.get(file) ?? readSource(file);
    snapshots.set(file, body);
    const lines = body.split(/\r?\n/);
    const start = lines.findIndex(line=>line.includes(anchor)) + 1;
    if (!start) return;
    return { file,symbol,start,end:Math.min(lines.length,start+4),digest:revision(body),classification };
  } catch { return; }
}
const snapshots = new Map<File,string>();
const references = Object.fromEntries((Object.keys(targets) as Target[]).map(target => [
  target, locate(target, ['ui','retryUI','route','rollback','configuration'].includes(target) ? 'INFERRED' : 'VERIFIED')
])) as Record<Target,SourceReference | undefined>;

const byOperation: Record<string,Target[]> = {
  'Action selected': ['ui','intent'],
  'Retry selected': ['retryUI','intent'],
  'Request accepted': ['route','intent'],
  'Intent validated': ['intent'],
  'Attempt stopped before writes': ['schedule','resume'],
  'Barrier paused before writes': ['schedule'],
  'Barrier resumed after retry': ['resume'],
  'HTTP 504 · Request timed out': ['timeout'],
  'HTTP 200 · Request processed': ['processed'],
  'Committed': ['transaction','dedupe','configuration','rollback'],
  'Reused durable record': ['transaction','dedupe','configuration','rollback'],
  'Attempt committed': ['transaction']
};
export function eventSources(operation: string): SourceReference[] {
  return (byOperation[operation] ?? []).flatMap(target => references[target] ?? []);
}
export function ledgerSource() { return references.read; }

export function inspectSource(ref: SourceReference, reader = readSource) {
  if (!Object.values(targets).some(([file,symbol])=>file===ref.file && symbol===ref.symbol)) {
    return { ...ref, state: 'UNAVAILABLE' as const, excerpt: null };
  }
  try {
    const body = reader(ref.file);
    if (revision(body) !== ref.digest) return { ...ref, state: 'CONTRADICTED' as const, excerpt: null };
    const lines = body.split(/\r?\n/).slice(ref.start-1,ref.end);
    // Excerpts are limited to static bundled anchors, never to an imported project or a request body.
    const excerpt = lines.map(line => /password|private.key|secret|token|authorization/i.test(line)
      ? '[redacted line]' : line).join('\n');
    return { ...ref,state:ref.classification,excerpt };
  } catch { return { ...ref,state:'UNAVAILABLE' as const,excerpt:null }; }
}
/** A mixed group never overstates confidence in the weakest referenced evidence. */
export function aggregateSourceState(sources: readonly {state:'VERIFIED'|'INFERRED'|'CONTRADICTED'|'UNAVAILABLE'}[]) {
  if (sources.some(source=>source.state==='CONTRADICTED')) return 'CONTRADICTED';
  if (!sources.length || sources.some(source=>source.state==='UNAVAILABLE')) return 'UNAVAILABLE';
  if (sources.some(source=>source.state==='INFERRED')) return 'INFERRED';
  return 'VERIFIED';
}
