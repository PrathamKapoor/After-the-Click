import { parentPort, workerData } from 'node:worker_threads';
import { runCookedHarness } from './cooked-harness.mjs';

const abort = new AbortController();
parentPort.once('message', message=>{
  if (message==='abort') abort.abort();
});
try {
  const result = await runCookedHarness(workerData.snapshot,{
    signal:abort.signal,
    mode:workerData.mode,
    onProgress:({phase})=>parentPort.postMessage({kind:'phase',phase})
  });
  parentPort.postMessage({kind:'result',result});
} catch {
  parentPort.postMessage({kind:'failed'});
} finally {
  parentPort.close();
}
