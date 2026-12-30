// Test-only deterministic process boundary. Parent terminates this process
// after its IPC witness, not using a simulated exception or elapsed-time guess.
import {advanceAdaptive} from '../../scripts/durable-adaptive.mjs';
const [dir,point]=process.argv.slice(2);
await advanceAdaptive(dir,{[point]:async()=>{process.send({point});await new Promise(resolve=>process.once('message',resolve));}});
