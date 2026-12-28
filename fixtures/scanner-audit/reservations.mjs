import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

export function openReservations(revision, databasePath, observe) {
  const store = new DatabaseSync(databasePath);
  store.exec('CREATE TABLE holds (intent TEXT PRIMARY KEY); CREATE TABLE notices (identity TEXT PRIMARY KEY, intent TEXT);');
  const placeHold = store.prepare('INSERT OR IGNORE INTO holds VALUES (?)');
  const writeNotice = store.prepare('INSERT OR IGNORE INTO notices VALUES (?, ?)');
  const attempts = new Map();
  const routes = new Map([['POST /reserve', reserve]]);

  function reserve(intent) {
    const attempt = (attempts.get(intent) ?? 0) + 1;
    attempts.set(intent, attempt);
    store.exec('BEGIN');
    placeHold.run(intent);
    writeNotice.run(revision === 'r1' ? intent : intent + ':' + attempt, intent);
    store.exec('COMMIT');
    return attempt === 1 ? 504 : 200;
  }

  const server = createServer((request, reply) => {
    const url = new URL(request.url, 'http://localhost');
    const handler = routes.get(request.method + ' ' + url.pathname);
    const start = BigInt(Date.now()) * 1000000n + process.hrtime.bigint() % 1000000n;
    const status = handler ? handler(url.searchParams.get('intent')) : 404;
    reply.writeHead(status).end(status === 200 ? 'Processed' : 'Response unavailable');
    observe({ name: request.method + ' ' + url.pathname, start, end: start + 1000000n, status });
  });
  server.once('close', () => store.close());
  return server;
}
