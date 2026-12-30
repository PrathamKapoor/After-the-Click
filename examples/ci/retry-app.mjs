// Deliberately tiny, separate synthetic application. The collector reads its DB,
// not its printed output. Run twice under the same request identity.
import { DatabaseSync } from 'node:sqlite';
const [dbPath, owner, key, attempt] = process.argv.slice(2);
const db = new DatabaseSync(dbPath);
db.exec('CREATE TABLE IF NOT EXISTS bookings (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, request_key TEXT NOT NULL, UNIQUE(owner,request_key)); CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY,owner TEXT NOT NULL,request_key TEXT NOT NULL)');
db.exec('BEGIN');
const saved = db.prepare('INSERT OR IGNORE INTO bookings(owner,request_key) VALUES (?,?)').run(owner,key);
if (saved.changes === 1) db.prepare('INSERT INTO jobs(owner,request_key) VALUES (?,?)').run(owner,key);
db.exec('COMMIT');
db.close();
// The first attempt deliberately loses its response after the commit.
if (attempt === '1') process.exitCode = 75;
else console.log('Request processed');
