// This client is an independently authorized stimulus, not an evidence authority.
// It reports HTTP attempts only. The platform runner must collect durable SQLite state.
function val(k) { const i=process.argv.indexOf('--'+k); if(i<0) throw Error('Missing '+k); return process.argv[i+1]; }
const url=val('url'), input=JSON.parse(val('input')), correlationKey=val('correlation-key');
const body={...input,request_id:correlationKey};
const send=async b=>{
  const r=await fetch(url+'/checkout',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b),signal:AbortSignal.timeout(5000)});
  return {status:r.status,body:await r.json()};
};
if(process.argv.includes('--unrelated')) {
  for(const b of [{...body,customer:'customer-B'},{...body,request_id:'other-'+correlationKey}]) {
    const pre=await send(b);
    if(pre.status!==200) throw Error('Unrelated fixture creation failed');
  }
}
const meta=[];
for(let i=1;i<=2;i++) {
  const r=await send(body);
  meta.push({attempt:i,status:r.status,outcomeId:r.body.id,correlationKey,operation:'INSERT',body:r.body});
}
console.log(JSON.stringify({scenario:'repetition-experiment',operation:'INSERT',correlationKey,attempts:meta,attemptsMeta:meta}));
if(meta.some(a=>a.status!==200)) process.exitCode=2;
