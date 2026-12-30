// Approved local interaction stimulus. No durable readback, no verdict.
export const bodyFor = id => ({request:id,action:{kind:'book',canteen:0,slot:1797406200000,name:'Synthetic',lines:[
 {item:'large',prep:'Jain',option:'',count:1,note:''},
 {item:'cold',prep:'Regular veg',option:'Standard sugar',count:1,note:''},
 {item:'sandwich',prep:'No onion or garlic',option:'Standard butter',count:1,note:''}],benefit:'Pass',payment:'UPI'}});
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
export async function runStimulus(baseUrl,device,send=fetch,{mode='repeat',dbPath,observe}={}) {
 if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl)||!/^[a-f0-9-]{36}$/.test(device))throw Error('Expected isolated loopback and UUID device');
 const cookie='pickup-device='+device, url=baseUrl+'/api/pickup';
 const call=async(method,body)=>{
  const response=await send(url,{method,headers:{cookie,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  return {status:response.status,body:await response.json()};
 };
 const pre=await call('GET');
 if(pre.status!==200)throw Error('GET bootstrap failed '+pre.status);
 const activate=await call('POST',{request:randomUUID(),action:{kind:'activate',tier:'large'}});
 if(activate.status!==200)throw Error('Pass activation failed '+activate.status);
 const attempted=[], observations={before:observe?.(device)};
 for(const attempt of [1,2]) {
  let response, lock;
  try {
   if(mode==='native-prewrite'&&attempt===1){lock=new DatabaseSync(dbPath);lock.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');}
   response=await call('POST',bodyFor(device));
   if(attempt===1)observations.afterFirst=observe?.(device);
  } finally {if(lock){try{lock.exec('ROLLBACK')}finally{lock.close()}}}
  const injected=mode==='response-loss'&&attempt===1;
  attempted.push({attempt,status:response.status,callerStatus:injected?504:response.status,statusOrigin:injected?'adapter-withheld-real-response':'native-app',ticketIds:(response.body.tickets??[]).map(t=>t.id),message:response.body.error??null});
 }
 observations.terminal=observe?.(device);
 return {bootstrap:pre.status,activation:activate.status,mode,attempts:attempted,observations};
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const arg=k=>process.argv[process.argv.indexOf(k)+1];
 const mode=process.argv.includes('--mode')?arg('--mode'):'repeat';
 const res=await runStimulus(arg('--base-url'),arg('--correlation-key'),fetch,{mode,dbPath:process.argv.includes('--db-path')?arg('--db-path'):undefined});
 console.log(JSON.stringify(res));
 if(res.attempts[0]?.status!==(mode==='native-prewrite'?503:200)||res.attempts[1]?.status!==200)process.exitCode=2;
}
