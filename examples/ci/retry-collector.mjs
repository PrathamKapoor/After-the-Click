// Trusted, operator-reviewed integration adapter. Never imported from the candidate.
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const now = () => process.hrtime.bigint().toString();
const digest = v => createHash('sha256').update(v).digest('hex');
export async function collect({ sourcePath, directory, coordinate, side, withhold }) {
  const owner = 'synthetic-student', requestKey = 'retry-' + coordinate.repetition;
  const payloadDigest = digest(JSON.stringify({ owner, requestKey }));
  const dbPath = join(directory,'readback.sqlite');
  const run = attempt => spawnSync(process.execPath,[sourcePath, dbPath, owner, requestKey,String(attempt)],{
    cwd:directory, env:{PATH:process.env.PATH ?? '',SYSTEMROOT:process.env.SYSTEMROOT ?? '',TEMP:directory,TMPDIR:directory},
    timeout:5000,maxBuffer:65536, encoding:'utf8',windowsHide:true
  });
  if(coordinate.scenario !== 'retry') throw new Error('Example collector supports only the retry coordinate');
  const firstNs=now(), first=run(1), retryNs=now(), retry=run(2), completedNs=now();
  const reads=[];
  // Missing/incorrect terminal operations give no trusted readback, not zero rows.
  if(first.status===75 && retry.status===0 && !(withhold && side==='candidate')) {
    try {
      const db=new DatabaseSync(dbPath,{readOnly:true});
      try {
        for(const [effect,table] of [['booking','bookings'],['confirmation','jobs']]) {
          const rows=db.prepare('SELECT id FROM '+table+' WHERE owner=? AND request_key=? ORDER BY id').all(owner,requestKey);
          reads.push({effect,count:rows.length,records:rows.map(r=>String(r.id)),complete:true,observedNs:now()});
        }
      } finally {db.close();}
    } catch { reads.length=0; }
  }
  const cutoffNs=(process.hrtime.bigint()+1000000n).toString();
  const bindings={logicalRequest:requestKey,cutoffNs,payloadDigest,attempts:2};
  const readback=reads.length?{completedNs,terminalAttempts:[1,2],intent:{owner,retryOwner:owner,requestKey,retryKey:requestKey,payloadDigest,retryPayloadDigest:payloadDigest,firstNs,retryNs},reads}:null;
  return {bindings,readback,observed:{firstExit:first.status,retryExit:retry.status,readback:reads.length?'collected':'unavailable'}};
}
