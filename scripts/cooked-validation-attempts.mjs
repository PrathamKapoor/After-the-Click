// Approved local interaction stimulus. No durable readback, no verdict.
export const bodyFor = id => ({request:id,action:{kind:'book',canteen:0,slot:1797406200000,name:'Synthetic',lines:[
 {item:'large',prep:'Jain',option:'',count:1,note:''},
 {item:'cold',prep:'Regular veg',option:'Standard sugar',count:1,note:''},
 {item:'sandwich',prep:'No onion or garlic',option:'Standard butter',count:1,note:''}],benefit:'Pass',payment:'UPI'}});
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export async function runStimulus(baseUrl,device,send=fetch) {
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
 const attempted=[];
 for(const attempt of [1,2]) {
  const response=await call('POST',bodyFor(device));
  attempted.push({attempt,status:response.status,ticketIds:(response.body.tickets??[]).map(t=>t.id),message:response.body.error??null});
 }
 return {bootstrap:pre.status,activation:activate.status,attempts:attempted};
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const arg=k=>process.argv[process.argv.indexOf(k)+1];
 const res=await runStimulus(arg('--base-url'),arg('--correlation-key'));
 console.log(JSON.stringify(res));
 if(res.attempts.some(a=>a.status!==200))process.exitCode=2;
}
