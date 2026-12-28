import { createApp } from '../src/server.ts';
const app = createApp(process.argv[2],Date.now,async completed => {
  if (completed === 1) {
    process.send?.({ held: true });
    await new Promise(() => {});
  }
});
process.send?.({ url: await app.listen() });