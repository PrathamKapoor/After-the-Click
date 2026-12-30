// Trusted integration for independently authored Python HTTP/SQLite fixture.
// Candidate output only provides readiness; record identities come from a
// separately opened read-only database after both scoped HTTP requests.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
const now=()=>process.hrtime.bigint().toString();
const digest=v=>createHash('sha256').update(v).digest('hex');
export async function collect({sourcePath,directory,coordinate,side,withhold}){
  if(coordinate.scenario!=='retry')throw Error('Unsupported reviewed scenario');
  const owner='fictional-shopper',requestKey='checkout-'+coordinate.repetition,payload={request_id:requestKey,customer:owner,item:'sample-item',qty:1};
  const payloadDigest=digest(JSON.stringify(payload)),dbPath=join(directory,'commerce.db');
  const child=spawn('python3',[sourcePath,'--db',dbPath,'--variant','dedupe'],{cwd:directory,env:{PATH:process.env.PATH??'',SYSTEMROOT:process.env.SYSTEMROOT??'',TEMP:directory,TMPDIR:directory},stdio:['ignore','pipe','ignore']});
  const exits=once(child,'exit');const lines=createInterface({input:child.stdout});
  const firstNsInit=now();let firstNs=firstNsInit,retryNs=firstNsInit,completedNs=firstNsInit,firstStatus=null,retryStatus=null,negativeControl=null,rows=[],readbackError=null,observedNs=null;
  try {
    const [line]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(5000)}),exits.then(()=>{throw Error('target exited before readiness')})]);
    const url=new URL(JSON.parse(line).url);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Expected disposable loopback target');
    const post=async body=>{const r=await fetch(url.origin+'/checkout',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});await r.arrayBuffer();return r.status;};
    // Explicit contamination control: identical key, unrelated owner, plus same
    // owner with distinct key. Neither may enter scoped verdict.
    const unrelatedA=await post({...payload,customer:'fictional-other'});
    const unrelatedB=await post({...payload,request_id:'different-key'});
    firstNs=now();firstStatus=await post(payload);retryNs=now();retryStatus=await post(payload);completedNs=now();
    if(unrelatedA!==200||unrelatedB!==200)throw Error('negative controls did not execute');
    if(!(withhold&&side==='candidate')&&firstStatus===200&&retryStatus===200) {
      const db=new DatabaseSync(dbPath,{readOnly:true});
      try{
        rows=db.prepare('SELECT id FROM purchases WHERE request_id=? AND customer=? ORDER BY id').all(requestKey,owner).map(r=>String(r.id));
        const others=db.prepare('SELECT count(*) AS n FROM purchases WHERE NOT(request_id=? AND customer=?)').get(requestKey,owner).n;
        negativeControl={unrelatedHttp:[unrelatedA,unrelatedB],unrelatedDurableRows:others,excludedFromScope:true};
        if(others!==2)throw Error('negative-control count differs');
        observedNs=now();
      }finally{db.close();}
    }
  }catch(error){rows=[];observedNs=null;readbackError=String(error.message??error);}
  finally{lines.close();if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');await exits.catch(()=>{});}
  const cutoffNs=(process.hrtime.bigint()+1000000n).toString();
  return {
    bindings:{logicalRequest:requestKey,cutoffNs,payloadDigest,attempts:2},
    readback:observedNs?{completedNs,terminalAttempts:[1,2],intent:{owner,retryOwner:owner,requestKey,retryKey:requestKey,payloadDigest,retryPayloadDigest:payloadDigest,firstNs,retryNs},reads:[{effect:'purchase',count:rows.length,records:rows,complete:true,observedNs}]}:null,
    observed:{firstStatus,retryStatus,readback:observedNs?'collected':'unavailable',negativeControl,readbackError}
  };
}
