// Readback is performed in the runner process, not the application's stdout.
// The operator must approve the actual target database and isolated run.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync, readFileSync } from 'node:fs';
import { resolve, isAbsolute, relative, sep } from 'node:path';
const ident = x => typeof x === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(x);
const quoted = x => { if (!ident(x)) throw new Error('invalid SQLite identifier'); return '"' + x + '"'; };
const hash = x => createHash('sha256').update(x).digest('hex');
export function verifyScript(config, argv) {
  if (config.kind !== 'sqlite-readback-v1' || !/^[a-f0-9]{64}$/.test(config.scriptSha256) || !argv[1] || !isAbsolute(argv[1])) return false;
  return hash(readFileSync(argv[1])) === config.scriptSha256;
}
export function scopedRead(config, workDir, before=false) {
  if (config.kind !== 'sqlite-readback-v1' || !config.correlationKey || !config.operation) throw new Error('unbound collector');
  const filename = resolve(workDir, config.file);
  const rel = relative(workDir, filename);
  if (!isAbsolute(config.file) && (rel === '..' || rel.startsWith('..'+sep) || isAbsolute(rel))) throw new Error('collector escaped disposable directory');
  if (!existsSync(filename)) {
    if (before && config.fresh === true && !isAbsolute(config.file)) return [];
    throw new Error('declared database missing');
  }
  if (!isAbsolute(config.file) && realpathSync(filename) !== filename) throw new Error('collector symlink rejected');
  if (!statSync(filename).isFile()) throw new Error('collector is not a database file');
  const db = new DatabaseSync(filename, {readOnly:true});
  try {
    // Only actual main-schema ordinary tables are durable witnesses. Views can
    // fabricate or suppress records; virtual/shadow tables are not reviewed here.
    quoted(config.table);
    const table = db.prepare("SELECT type,wr FROM pragma_table_list WHERE schema='main' AND name = ? COLLATE NOCASE").all(config.table);
    if (table.length !== 1 || table[0].type !== 'table') throw new Error(/^rowid$/i.test(config.idColumn) ? 'implicit SQLite rowid unavailable or shadowed' : 'collector requires an ordinary durable table');
    const equalText = column => '(typeof('+quoted(column)+") = 'text' AND "+quoted(column)+' COLLATE BINARY = ?)';
    let rows;
    if (config.jsonState) {
      const j = config.jsonState;
      const selected = db.prepare('SELECT ' + quoted(j.payloadColumn) + ' AS payload FROM ' + quoted(config.table) + ' WHERE ' + equalText(j.keyColumn) + ' LIMIT 2').all(j.key);
      if (selected.length !== 1) throw new Error('state key absent or ambiguous');
      const payload = JSON.parse(selected[0].payload);
      const values = payload?.[j.array];
      if (!Array.isArray(values) || values.length > 10000) throw new Error('invalid or oversized state array');
      const identity = j.hashedCorrelation ? hash(config.correlationKey) : config.correlationKey;
      if (values.some(r => !r || typeof r !== 'object' || typeof r[config.correlationColumn] !== 'string')) throw new Error('unattributable state row');
      rows = values.filter(r => r[config.correlationColumn] === identity && (!config.fixedScope || r[config.fixedScope.column] === config.fixedScope.value));
    } else {
      let identity = quoted(config.idColumn);
      if (/^rowid$/i.test(config.idColumn)) {
        // An implicit SQLite rowid is a genuine stable record identity within
        // this read boundary, but an explicit shadow column or WITHOUT ROWID
        // table cannot establish that meaning. Do not fall back to receipt IDs.
        const columns = db.prepare("SELECT name FROM pragma_table_xinfo(?, 'main')").all(config.table);
        if (table.length !== 1 || table[0].type !== 'table' || table[0].wr !== 0 ||
            columns.some(column => String(column.name).toLowerCase() === 'rowid'))
          throw new Error('implicit SQLite rowid unavailable or shadowed');
        identity = 'CAST(rowid AS TEXT)';
      }
      rows = config.fixedScope ? db.prepare('SELECT ' + identity + ' AS __atc_identity FROM ' + quoted(config.table) + ' WHERE ' + equalText(config.correlationColumn) + ' AND ' + equalText(config.fixedScope.column) + ' LIMIT 10001').all(config.correlationKey,config.fixedScope.value) : db.prepare('SELECT ' + identity + ' AS __atc_identity FROM ' + quoted(config.table) + ' WHERE ' + equalText(config.correlationColumn) + ' LIMIT 10001').all(config.correlationKey);
      if (rows.length > 10000) throw new Error('collector row limit exceeded');
    }
    const ids = new Set();
    return rows.map(row => {
      const id = config.jsonState ? row[config.idColumn] : row.__atc_identity;
      if ((typeof id !== 'string' && !Number.isSafeInteger(id)) || String(id).trim().length === 0 || String(id).trim() !== String(id) || ids.has(String(id))) throw new Error('missing or duplicate durable identity');
      ids.add(String(id));
      // Evidence needs identities, not unrestricted target data.
      return {id:String(id)};
    });
  } finally { db.close(); }
}
