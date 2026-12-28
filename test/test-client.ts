import { setTimeout } from 'node:timers/promises';
export async function finished(read: () => Promise<Response>) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const response = await read();
    if (!response.ok) throw new Error('Comparison read failed: ' + response.status);
    const data = await response.json();
    if (data.status === 'complete') return data;
    if (data.status !== 'running') throw new Error('Unexpected comparison status: ' + data.status);
    await setTimeout(10);
  }
  throw new Error('Comparison test deadline exceeded');
}