const present = value => typeof value === 'string' && value.length > 0;
const positiveIndex = value => Number.isInteger(value) && value >= 1;
const consistent = (a, b) => a === undefined || b === undefined || a === b;

function coordinates(run) {
  return {
    workflow: present(run.workflow) ? run.workflow : undefined,
    schedule: present(run.schedule) ? run.schedule : undefined,
    repetition: positiveIndex(run.repetition) ? run.repetition : undefined,
    input: present(run.inputKey) ? run.inputKey : undefined
  };
}

// Pair only mutual singletons. A duplicate or missing coordinate cannot silently pick the next item in an array.
function candidates(left, right, pairs, used, compatible) {
  const byLeft = left.map(() => []);
  const byRight = right.map(() => []);
  left.forEach((entry, index) => {
    if (pairs.has(index)) return;
    right.forEach((peer, other) => {
      if (!used.has(other) && compatible(entry, peer)) {
        byLeft[index].push(other);
        byRight[other].push(index);
      }
    });
  });
  return { byLeft, byRight };
}

function joinSingletons({ byLeft, byRight }, pairs, used, relation) {
  byLeft.forEach((matches, index) => {
    if (matches.length !== 1 || byRight[matches[0]].length !== 1) return;
    pairs.set(index, { peer: matches[0], relation });
    used.add(matches[0]);
  });
}

export function matchRuns(baselineRuns, candidateRuns) {
  const left = baselineRuns.map(coordinates);
  const right = candidateRuns.map(coordinates);
  const pairs = new Map();
  const used = new Set();
  const exact = (a, b) => Boolean(a.workflow && a.schedule && a.repetition) && a.workflow === b.workflow &&
    a.schedule === b.schedule && a.repetition === b.repetition && a.input === b.input;
  const compatible = (a, b) => a.schedule !== undefined && a.schedule === b.schedule &&
    consistent(a.workflow, b.workflow) && consistent(a.repetition, b.repetition) && consistent(a.input, b.input);
  joinSingletons(candidates(left, right, pairs, used, exact), pairs, used, 'matched');
  const remaining = candidates(left, right, pairs, used, compatible);
  joinSingletons(remaining, pairs, used, 'legacy');

  const baseline = baselineRuns.map((run, index) => {
    const match = pairs.get(index);
    return {
      left: run,
      right: match ? candidateRuns[match.peer] : null,
      status: match?.relation ?? (remaining.byLeft[index].length ? 'ambiguous' : 'baseline-only')
    };
  });
  const candidate = candidateRuns.flatMap((run, index) => used.has(index) ? [] : [{
    left: null, right: run, status: remaining.byRight[index].length ? 'ambiguous' : 'candidate-only'
  }]);
  return [...baseline, ...candidate];
}

const lifecycle = new Map([
  ['Action selected', 'action-selection'], ['Retry selected', 'action-selection'], ['Request accepted', 'request-accepted'],
  ['Intent validated', 'intent-validated'], ['Barrier paused before writes', 'barrier-paused'],
  ['Barrier resumed after retry', 'barrier-resumed']
]);

function describe(event) {
  const operation = event.operation ?? '';
  const workflow = present(event.workflow) ? event.workflow : undefined;
  const occurrence = positiveIndex(event.occurrence) ? event.occurrence : undefined;
  const status = /^HTTP (\d{3})\b/.exec(operation)?.[1];
  const complete = positiveIndex(event.attempt) && present(event.component);
  const slot = phase => complete ? JSON.stringify([event.attempt, event.component, phase]) : undefined;
  if (operation === 'Committed' || operation === 'Reused durable record') {
    return { slot: slot('durable-effect'), workflow, occurrence, type: 'effect', outcome: operation };
  }
  if (status) return { slot: slot('http-response'), workflow, occurrence, type: 'outcome', outcome: status };
  if (operation === 'Attempt committed' || operation === 'Attempt stopped before writes') {
    return { slot: slot('attempt-terminal'), workflow, occurrence, type: 'outcome', outcome: operation };
  }
  if (lifecycle.has(operation)) return { slot: slot(lifecycle.get(operation)), workflow, occurrence, type: 'lifecycle' };
  return { slot: present(operation) ? slot(operation) : undefined, workflow, occurrence, type: 'instrumentation' };
}

export function alignEvents(baselineTrace, candidateTrace) {
  const left = baselineTrace.map(describe);
  const right = candidateTrace.map(describe);
  const pairs = new Map();
  const used = new Set();
  const matching = candidates(left, right, pairs, used, (a, b) => a.slot !== undefined && a.slot === b.slot &&
    a.type === b.type && consistent(a.workflow, b.workflow) && consistent(a.occurrence, b.occurrence));
  joinSingletons(matching, pairs, used, 'matched');

  function gap(event, descriptor, ambiguous, side) {
    return {
      left: side === 'left' ? event : null, right: side === 'right' ? event : null,
      changed: false, kind: ambiguous ? 'ambiguous' : descriptor.type === 'instrumentation' ? 'instrumentation' : 'unmatched', ambiguous
    };
  }

  const rows = [];
  let nextCandidate = 0;
  function before(limit) {
    while (nextCandidate < limit) {
      const index = nextCandidate++;
      if (!used.has(index)) rows.push(gap(candidateTrace[index], right[index], matching.byRight[index].length > 0, 'right'));
    }
  }
  baselineTrace.forEach((event, index) => {
    const match = pairs.get(index);
    if (!match) {
      rows.push(gap(event, left[index], matching.byLeft[index].length > 0, 'left'));
      return;
    }
    before(match.peer);
    const descriptor = left[index];
    const changed = (descriptor.type === 'effect' || descriptor.type === 'outcome') && descriptor.outcome !== right[match.peer].outcome;
    rows.push({
      left: event, right: candidateTrace[match.peer], changed,
      kind: changed ? descriptor.type : descriptor.type === 'instrumentation' ? 'instrumentation' : 'same', ambiguous: false
    });
  });
  before(candidateTrace.length);
  return rows;
}

export function firstDivergence(rows, { effects } = {}) {
  const index = rows.findIndex(row => row.changed && (effects === undefined ||
    (row.kind === 'effect' && effects.includes(row.left.component))));
  return index < 0 ? undefined : index;
}
