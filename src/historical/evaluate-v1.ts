import type { Claim, Manifest } from './contracts.ts';
import type { RunEvidence } from './fixture.ts';
export const supported = 'Supported in tested cases';
export const refuted = 'Refuted';
export const unresolved = 'Unresolved';

function decisiveCount(run: RunEvidence, effect: string) {
  const boundary = Math.max(...run.trace.filter(event => event.operation === 'Attempt committed' ||
    event.operation === 'Attempt stopped before writes').map(event => event.observedAt));
  const values = new Set(run.ledgerReads.filter(read => read.effect === effect && read.authority === 'sqlite-ledger' &&
    read.revision === run.revision && read.configDigest === run.configDigest && read.complete &&
    read.observedAt >= boundary && read.observedAt <= run.cutoff &&
    Number.isInteger(read.count) && read.count >= 0).map(read => read.count));
  return values.size === 1 ? [...values][0] : undefined;
}

export function evaluate(claim: Claim, manifest: Manifest, runs: RunEvidence[], repeats: number) {
  const ordered = claim.requiredSchedules.flatMap(schedule => runs.filter(run =>
    run.schedule === schedule && run.workflow === claim.workflow && run.revision === manifest.revision &&
    run.configDigest === manifest.configDigest && run.terminal &&
    [1,2].every(attempt => run.trace.some(event => event.attempt === attempt && event.run === run.id &&
      event.revision === run.revision && event.configDigest === run.configDigest &&
      (event.operation === 'Attempt committed' || event.operation === 'Attempt stopped before writes')))));
  const required = claim.requiredSchedules.length * repeats;
  const clauses = claim.clauses.map(clause => {
    const valid = ordered.flatMap(run => {
      const count = run.readEffects.includes(clause.effect) ? decisiveCount(run,clause.effect) : undefined;
      return count === undefined ? [] : [{ run, count }];
    });
    const failures = valid.filter(({count}) => clause.operator === 'eq' ? count !== clause.value : count > clause.value);
    const complete = claim.requiredSchedules.every(schedule => new Set(valid.filter(({run}) => run.schedule === schedule).map(({run}) => run.id)).size === repeats);
    return { ...clause, status: failures.length ? refuted : complete ? supported : unresolved,
      tested: valid.length, required, witnesses: failures.map(({run}) => run.id),
      evidence: failures.length ? 'Contradicted' : complete ? 'Verified' : 'Uncertain' };
  });
  const status = clauses.some(c => c.status === refuted) ? refuted : clauses.every(c => c.status === supported) ? supported : unresolved;
  return { build: manifest.build, revision: manifest.revision, configDigest: manifest.configDigest, status, clauses, runs };
}
export function classify(baseline: string, candidate: string) {
  if (baseline === unresolved || candidate === unresolved) return 'Unresolved comparison';
  if (baseline === supported) return candidate === refuted ? 'Regression' : 'No alert';
  return candidate === refuted ? 'Existing defect' : 'Possible fix in tested cases';
}
