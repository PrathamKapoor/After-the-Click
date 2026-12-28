import { createApp } from './server.ts';
import { judgeConfiguration } from './judge-policy.ts';
const config = judgeConfiguration({
  JUDGE_MODE:process.env.JUDGE_MODE,PORT:process.env.PORT,DEMO_DIR:process.env.DEMO_DIR,
  PUBLIC_ORIGIN:process.env.PUBLIC_ORIGIN
});
const app = config.mode === 'judge'
  ? createApp(config.dataDir, Date.now, undefined, { mode:'judge',publicOrigin:config.publicOrigin })
  : createApp(process.env.DEMO_DIR ?? '.local');
console.log('After the Click is listening at ' + await app.listen(config.mode === 'judge' ? config.port : Number(process.env.PORT ?? 4260)));

let shutdown:Promise<void>|undefined;
function stop() {
  shutdown ??= app.close().finally(()=>{if (process.connected) process.disconnect?.();});
  return shutdown;
}
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
if (process.send) process.on('message',message=>{if (message==='shutdown') void stop();});
