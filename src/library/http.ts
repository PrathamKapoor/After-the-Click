import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { InputError, stringField } from '../contracts.ts';
import type { Manifest, Schedule } from '../contracts.ts';
import { LibraryReservation } from './lending.ts';

async function readReservation(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1024) throw new InputError('body', 'reservation input too large', 413);
    chunks.push(chunk as Buffer);
  }
  let input: unknown;
  try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new InputError('body', 'expected a JSON object'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('body', 'expected a JSON object');
  const data = input as Record<string, unknown>;
  return { item: stringField(data.item, 'item'), key: stringField(data.key, 'key') };
}

export function createLibraryApp(dir: string, manifest: Manifest, schedule: Schedule, clock = Date.now) {
  const reservation = new LibraryReservation(dir, manifest, schedule, clock);
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (req.method !== 'POST' || req.url !== '/reservations') throw new InputError('route', 'unavailable', 404);
      const { item, key } = await readReservation(req);
      const { status, message } = reservation.submit(item, key);
      res.statusCode = status;
      res.end(JSON.stringify({ message }));
    } catch (error) {
      res.statusCode = error instanceof InputError ? error.status : 500;
      res.end(JSON.stringify({ error: error instanceof InputError ? error.message : 'Library fixture unavailable' }));
    }
  });
  return {
    ledger: reservation.ledger,
    evidence: () => reservation.evidence(),
    async listen() {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Library fixture did not open loopback socket');
      return 'http://127.0.0.1:' + address.port;
    },
    async close() {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  };
}
