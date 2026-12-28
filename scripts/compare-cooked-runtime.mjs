import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [baselineSource, baselinePrepared, currentPrepared, output] = process.argv.slice(2).map(value => resolve(value));
assert.ok(output, 'Pass baseline source, baseline prepared snapshot, current prepared snapshot and output file.');
const currentSource = process.cwd();
const pairs = {
  baseline: { source: baselineSource, snapshot: baselinePrepared },
  candidate: { source: currentSource, snapshot: currentPrepared },
};
const measurements = [];
try {
  for (const [iteration, label] of ['baseline','candidate','candidate','baseline'].entries()) {
    const { source, snapshot } = pairs[label];
    process.chdir(source);
    const { runCookedHarness } = await import(pathToFileURL(resolve(source,'scripts/cooked-harness.mjs')).href);
    const phases = [];
    const start = performance.now();
    const result = await runCookedHarness(snapshot,{onProgress: ({phase}) => {
      phases.push({phase, startMs: Math.round(performance.now()-start)});
    }});
    const totalMs = Math.round(performance.now()-start);
    const outcomes = result.report.runs.map(run => [run.firstServerStatus,run.callerFirstStatus,run.retryServerStatus,run.after.ticket,run.after.held]);
    assert.deepEqual(outcomes,[[200,504,200,1,1],[200,504,200,2,2]]);
    measurements.push({iteration:iteration+1,label,totalMs,phases,outcomes});
    console.log(JSON.stringify(measurements.at(-1)));
    await writeFile(output,JSON.stringify({node:process.version,platform:process.platform,
      scenario:'saved-response-lost',measurements},null,2)+'\n');
  }
} finally { process.chdir(currentSource); }
