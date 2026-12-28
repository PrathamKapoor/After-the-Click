import { createHash } from 'node:crypto';

export const schedules = ['saved', 'closed', 'late_save', 'late_stop'] as const;
export type Schedule = typeof schedules[number];
export const source = 'After a timeout, retry once with the same request key. You will get exactly one booking and at most one confirmation job.';
export const equipmentSource = 'After a timeout, retry once with the same request key. You will get exactly one equipment hold and at most one pickup task.';
export type Effect = { id: string; label: string; phrase: string; operator: 'eq' | 'lte'; dedupe: 'request' | 'attempt' };
export type Manifest = {
  schemaVersion: 1; workflow: string; action: string; build: string; revision: string;
  effects: Effect[]; configDigest: string; retryWindow: number; policy: string; fixtures: readonly Schedule[];
  components: { id: string; source: { file: string; symbol: string; revision: string } }[];
  edges: { from: string; to: string }[];
  checks: { id: string; cost: number; freshnessMs: number }[];
};
export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const manifests: Manifest[] = ['workshop', 'equipment'].flatMap(workflow =>
  ['A', 'B', 'C'].map((build, i) => {
    const workshop = workflow === 'workshop';
    const effects: Effect[] = [
      { id: workshop ? 'booking' : 'hold', label: workshop ? 'Bookings' : 'Equipment holds',
        phrase: workshop ? 'exactly one booking' : 'exactly one equipment hold', operator: 'eq', dedupe: i === 2 ? 'attempt' : 'request' },
      { id: workshop ? 'job' : 'pickup', label: workshop ? 'Confirmation jobs' : 'Pickup tasks',
        phrase: workshop ? 'at most one confirmation job' : 'at most one pickup task', operator: 'lte', dedupe: i ? 'attempt' : 'request' }
    ];
    const revision = workflow + '-' + build + '-1';
    const components = [
      { id: 'portal', file: 'public/app.js', symbol: 'register' },
      { id: 'endpoint', file: 'src/server.ts', symbol: '/register/' },
      { id: 'handler', file: 'src/fixture.ts', symbol: 'RegistrationRun.submit' },
      ...effects.map(effect => ({ id: effect.id, file: 'src/fixture.ts', symbol: 'RegistrationRun.commit' }))
    ].map(({id,file,symbol}) => ({ id, source: { file,symbol,revision } }));
    const edges = [{ from: 'portal', to: 'endpoint' }, { from: 'endpoint', to: 'handler' },
      ...effects.map(effect => ({ from: 'handler', to: effect.id }))];
    const configuration = { schemaVersion: 1 as const, workflow, action: workshop ? 'Register' : 'Reserve equipment',
      build: workshop ? build : ['K', 'R', 'T'][i], revision, effects, components, edges,
      checks: [{ id: 'seat', cost: 1, freshnessMs: 86400000 }, { id: 'job', cost: 2, freshnessMs: 86400000 },
        { id: 'pending', cost: 3, freshnessMs: 86400000 }],
      retryWindow: 60000, policy: 'demo-1', fixtures: schedules };
    return { ...configuration, configDigest: digest(configuration) };
  }));
export function guidance(workflow: string) {
  const text = workflow === 'equipment' ? equipmentSource : source;
  const effects = manifests.find(m => m.workflow === workflow)!.effects;
  return { schemaVersion: 1, guide: workflow === 'equipment' ? 'GUIDE-02' : 'GUIDE-01', revision: 3,
    text, audience: 'student', trigger: 'timeout', retryCount: 1, retryWindow: 60000,
    constraints: 'Same action, request key and payload', boundary: 'both attempts terminal and ledgers read',
    clauses: effects.map(effect => {
      const start = text.indexOf(effect.phrase);
      return { effect: effect.id, text: effect.phrase, start, end: start + effect.phrase.length, operator: effect.operator, value: 1, unit: 'durable records' };
    }) };
}
export type Claim = ReturnType<typeof guidance> & { id: string; reviewer: string; confirmedAt: number; workflow: string; requiredSchedules: Schedule[] };
export class InputError extends Error {
  status: number;
  constructor(field: string, message: string, status = 400) { super(field + ': ' + message); this.status = status; }
}
export function stringField(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new InputError(field, 'expected a nonempty string up to 256 characters');
  return value;
}
