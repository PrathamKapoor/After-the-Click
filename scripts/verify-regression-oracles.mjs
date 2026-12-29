import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { evaluateObligation } from '../src/obligations.ts';
import { compareJudge } from '../src/judge-stateless.ts';

const scope = { application: 'app', run: 'run', effect: 'effect', revision: '1', request: 'request',
  owner: 'owner', collector: 'collector' };
const predicates = ['eq', 'lte', 'gte'].flatMap(kind => Array.from({ length: 6 }, (_, value) => ({ kind, value })));
predicates.push({ kind: 'exists' }, { kind: 'absent' });

const relation = {
  eq: (actual, threshold) => actual === threshold,
  lte: (actual, threshold) => actual <= threshold,
  gte: (actual, threshold) => actual >= threshold,
  exists: actual => actual > 0,
  absent: actual => actual === 0
};
let predicateCases = 0;
for (const predicate of predicates) for (let count = 0; count < 16; count++) {
  for (const complete of [false, true]) for (const terminal of [false, true]) {
    for (const boundaryKind of ['current', 'terminal']) {
      const context = { ...scope, boundary: 10, cutoff: 20, boundaryKind };
      const observation = { ...scope, kind: 'aggregate', count, complete, terminal, observedAt: 15 };
      // Thresholds are at most five. Sixteen covers the stable tail of every tested predicate.
      const upper = complete && (terminal || boundaryKind === 'current') ? count : 16;
      const truths = Array.from({ length: upper - count + 1 }, (_, i) => relation[predicate.kind](count + i, predicate.value));
      const expected = truths.every(Boolean) ? 'Supported in tested cases' :
        truths.every(truth => !truth) ? 'Refuted' : 'Unresolved';
      assert.equal(evaluateObligation(predicate, context, [observation]).status, expected,
        JSON.stringify({ predicate, count, complete, terminal, boundaryKind }));
      predicateCases++;
    }
  }
}

const controls = new Map([[2, { comparisons: 0, executions: 0, findings: {} }], [3, { comparisons: 0, executions: 0, findings: {} }]]);
const builds = ['A', 'B', 'C'];
const schedules = ['saved', 'closed', 'late_save', 'late_stop'];
const effects = ['booking', 'job'];
const subsets = [['booking'], ['job'], effects];
const count = (build, effect, schedule) => ['closed', 'late_stop'].includes(schedule) ? 1 :
  effect === 'booking' ? (build === 'C' ? 2 : 1) : build === 'A' ? 1 : 2;

for (const [repeats, summary] of controls) {
  for (const baseline of builds) for (const candidate of builds) for (const schedule of schedules) {
    for (const requested of subsets) for (const withhold of [false, true]) {
      const parameters = { workflow: 'workshop', baseline, candidate, schedule, effects: requested, repeats, withhold };
      const context = JSON.stringify(parameters);
      const response = compareJudge(parameters);
      const left = requested.map(effect => count(baseline, effect, schedule) !== 1);
      const right = requested.map(effect => count(candidate, effect, schedule) !== 1);
      const finding = withhold ? 'Unresolved comparison' :
        right.some((breach, i) => breach && !left[i]) ? 'Regression' :
          right.some((breach, i) => breach && left[i]) ? 'Existing defect' :
            left.some((breach, i) => breach && !right[i]) ? 'Possible fix in tested cases' : 'No alert';
      assert.deepEqual(response.executed, parameters, context);
      assert.equal(response.comparison.finding, finding, context);
      const runIds = new Set();
      for (const [side, build] of [baseline, candidate].entries()) {
        const release = response.releases[side];
        assert.equal(release.first.status, 504, context);
        assert.equal(release.retry.status, 200, context);
        assert.deepEqual(release.result.runs.map(run => run.repetition),
          Array.from({ length: repeats }, (_, i) => i + 1), context);
        assert.deepEqual(release.result.clauses.map(clause => clause.effect), requested, context);
        for (const run of release.result.runs) {
          runIds.add(run.id);
          if (withhold) {
            assert.equal(release.counts, null, context);
            assert.deepEqual([run.counts, run.ledgerReads, run.records], [{}, [], []], context);
          } else for (const effect of effects) {
            const expected = count(build, effect, schedule);
            assert.equal(run.counts[effect], expected, context);
            assert.equal(run.records.filter(record => record.effect === effect).length, expected, context);
            assert.equal(run.ledgerReads.find(read => read.effect === effect)?.count, expected, context);
          }
        }
        for (const clause of release.result.clauses) {
          assert.equal(clause.required, repeats, context);
          assert.equal(clause.tested, withhold ? 0 : repeats, context);
          assert.equal(clause.status, withhold ? 'Unresolved' : count(build, clause.effect, schedule) === 1 ?
            'Supported in tested cases' : 'Refuted', context);
        }
      }
      assert.equal(runIds.size, 2 * repeats, context);
      const { receiptDigest, receiptDigestAlgorithm, ...evidence } = response.evidence;
      assert.equal(receiptDigest, createHash('sha256').update(JSON.stringify({ ...response, evidence })).digest('hex'), context);
      summary.comparisons++;
      summary.executions += 2 * repeats;
      summary.findings[finding] = (summary.findings[finding] ?? 0) + 1;
    }
  }
}
assert.equal(predicateCases, 2560);
assert.ok([...controls.values()].every(row => row.comparisons === 216));
console.log(JSON.stringify({ node: process.version, platform: process.platform, predicateCases,
  repeatedWorkshopMatrix: Object.fromEntries(controls) }, null, 2));
