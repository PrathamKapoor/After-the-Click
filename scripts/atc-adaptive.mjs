// Fresh local state only. No environment credentials, network, arbitrary target,
// or hidden retry. stdout is bounded, structured, and contains no database rows.
import {setTimeout as wait} from 'node:timers/promises';
import {initAdaptive,rerunAdaptive,statusAdaptive,advanceAdaptive,cancelAdaptive,approveSource,completeDelayed} from './durable-adaptive.mjs';
const [verb,dir,...raw]=process.argv.slice(2);
const args=raw.filter(x=>x!=='--json');
const ok=(v,m)=>{if(!v)throw Error(m);};
try{
  ok(dir,'Expected a private state directory');
  let result;
  if(verb==='init'){
    ok(args.length>=3&&args[0]==='--fixture'&&args[2]==='--approve-local-synthetic'&&(args.length-3)%2===0,'init STATE --fixture healthy|duplicate|withheld|conflict|delayed --approve-local-synthetic [--max-reads N] [--max-ms N] [--lease-ms N]');
    const options={approve:true};const names=new Map([['--max-reads','maxReads'],['--max-ms','maxMs'],['--lease-ms','leaseMs']]);
    for(let i=3;i<args.length;i+=2){const key=names.get(args[i]);ok(key&&!Object.hasOwn(options,key)&&/^[1-9][0-9]{0,7}$/.test(args[i+1]),'Invalid or duplicate resource limit');options[key]=Number(args[i+1]);}
    result=initAdaptive(dir,args[1],options);process.exitCode=0;
  }else if(verb==='rerun'){
    ok(args.length===3&&args[0]==='--new'&&args[2]==='--approve-local-synthetic','rerun OLD --new NEW --approve-local-synthetic');result=rerunAdaptive(dir,args[1],true);process.exitCode=0;
  }else if(verb==='approve-source'){
    ok(args.length===3&&args[0]==='--source'&&args[2]==='--approve-local-synthetic','approve-source STATE --source primary --approve-local-synthetic');result=approveSource(dir,args[1],true);
  }else if(verb==='worker'){
    ok(args.length===1&&args[0]==='--approve-local-synthetic','worker STATE --approve-local-synthetic');result=completeDelayed(dir,true);
  }else{
    ok(args.length===0,'Unexpected flags: state and optional --json only');
    if(verb==='status')result=statusAdaptive(dir);
    else if(verb==='cancel')result=cancelAdaptive(dir);
    else if(verb==='resume')result=await advanceAdaptive(dir);
    else if(verb==='run'){
      // Inspect persisted deadline even while stopped for an optional source.
      result=await advanceAdaptive(dir);
      // Always bounded even with a busy peer. Queued reads do not consume
      // budget while waiting; absolute persisted deadline is authoritative.
      const stop=Date.now()+5000;
      while(!['complete','exhausted','cancelled','approval-required'].includes(result.phase)&&Date.now()<=stop){
        result=await advanceAdaptive(dir);
        if(!['complete','exhausted','cancelled','approval-required'].includes(result.phase))await wait(30);
      }
    }else throw Error('Expected init, status, resume, run, cancel, worker or approve-source');
  }
  console.log(JSON.stringify(result));
  if(!['init','rerun'].includes(verb))process.exitCode=result.currentVerdict==='supported'?0:result.currentVerdict==='contradicted'?10:11;
}catch(e){console.error(JSON.stringify({error:String(e.message??'Invalid state').slice(0,300)}));process.exitCode=2;}
