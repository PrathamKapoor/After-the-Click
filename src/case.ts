export const checks = [{ id: 'seat', cost: 1 }, { id: 'job', cost: 2 }, { id: 'pending', cost: 3 }] as const;
export type Check = { id: typeof checks[number]['id']; cost: number };
export type Readings = Partial<Record<Check['id'], boolean>>;
export type Question = 'status' | 'eventualJobs';
type History = { values: Required<Readings>; status: string; eventualJobs: number };

export function histories(dedupesJob: boolean): History[] {
  const states = [
    { seat: true, job: true, pending: false },
    { seat: false, job: false, pending: false },
    { seat: false, job: false, pending: true }
  ];
  return states.flatMap(values => {
    const status = values.seat ? 'Seat saved' : values.pending ? 'Still running' : 'Closed without writing';
    const possibleOriginalWrites = values.pending ? [0,1] : [Number(values.job)];
    return possibleOriginalWrites.map(writes => ({ values, status, eventualJobs: dedupesJob ? 1 : 1 + writes }));
  });
}
export function plan(model: History[], readings: Readings, permitted: readonly Check[], question: Question, budget = Infinity) {
  const remaining = model.filter(history => checks.every(({id}) => readings[id] === undefined || history.values[id] === readings[id]));
  const answerSet = new Set(remaining.map(h => h[question]));
  const answers = [...answerSet].sort();
  const candidates = permitted.filter(c => readings[c.id] === undefined).sort((a,b) => a.id.localeCompare(b.id));
  const distinguishes = (subset: readonly Check[]) => remaining.every(a => remaining.every(b =>
    a[question] === b[question] || subset.some(check => a.values[check.id] !== b.values[check.id])));
  const subsets = candidates.reduce<Check[][]>((sets, check) => [...sets, ...sets.map(set => [...set,check])], [[]]);
  const solutions = subsets.filter(distinguishes).map(set => ({ checks: set, cost: set.reduce((sum,c) => sum+c.cost,0) }))
    .sort((a,b) => a.cost-b.cost || a.checks.length-b.checks.length ||
      a.checks.map(c=>c.id).join(',').localeCompare(b.checks.map(c=>c.id).join(',')));
  const best = solutions.find(s => s.cost <= budget);
  const reason = !remaining.length ? 'Model mismatch' : answers.length === 1 ? 'Already known' : best ? 'Checks available' :
    solutions.length ? 'Insufficient budget' : distinguishes(checks) ? 'Evidence unavailable' : 'Inherent ambiguity';
  return { answers, reason, checks: remaining.length ? best?.checks ?? [] : [], cost: remaining.length ? best?.cost ?? 0 : 0 };
}
export const waitAdvice = 'We’re checking whether your registration went through. Please wait before trying again. Check your registration status or contact the organiser.';