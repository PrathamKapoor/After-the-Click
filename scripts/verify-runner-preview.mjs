// Real loopback wrapper smoke. Synthetic in-memory users only, no external provider.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
const socket=createServer();
await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
const port=socket.address().port;
await new Promise(resolve=>socket.close(resolve));
const origin='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['scripts/serve-judge.mjs'],{
 env:{...process.env,ATC_LOCAL_DEMO:'1',PORT:String(port)},stdio:['ignore','pipe','pipe']
});
child.stdout.resume();child.stderr.resume();
const statuses={};
try {
 for(let i=0;i<100;i++){try{if((await fetch(origin+'/api/health')).ok)break;}catch{}await delay(100);}
 const request=(path,{method='GET',body,cookie,token,headerOrigin=origin}={})=>fetch(origin+path,{method,headers:{
   'content-type':'application/json',origin:headerOrigin,...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{})},
   ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
 const sign=await request('/api/auth/sign-up/email',{method:'POST',body:{email:'synthetic@example.invalid',password:'Synthetic-pass-123!',name:'Synthetic operator'}});
 assert.equal(sign.status,200);statuses.signup=sign.status;
 const cookie=sign.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
 assert.ok(cookie);
 const overview=await request('/api/workspace/overview',{cookie});assert.equal(overview.status,200);
 const ws=(await overview.json()).workspaces[0].id;
 const project=await request('/api/workspace/workspaces/'+ws+'/projects',{method:'POST',cookie,body:{name:'Synthetic smoke'}});
 assert.equal(project.status,201);statuses.createProject=project.status;
 const id=(await project.json()).id;
 const reg=await request('/api/workspace/projects/'+id+'/runners',{method:'POST',cookie,body:{capabilities:['node']}});
 assert.equal(reg.status,201);const {token,runnerId}=await reg.json();assert.match(token,/^atr_/);
 const route='/api/runner/poll';
 const anonymous=await request(route,{method:'POST',body:{}});assert.equal(anonymous.status,401);statuses.unauthenticated=anonymous.status;
 const browser=await request(route,{method:'POST',cookie,body:{}});assert.equal(browser.status,401);statuses.cookieNotBearer=browser.status;
 const allowed=await request(route,{method:'POST',token,body:{}});assert.equal(allowed.status,200);assert.equal((await allowed.json()).lease,null);statuses.authorizedRunner=allowed.status;
 const forged=await request('/api/workspace/workspaces/'+ws+'/projects',{method:'POST',cookie,headerOrigin:'https://127.0.0.1:'+port,body:{name:'Must not create'}});
 assert.equal(forged.status,403);statuses.wrongScheme=forged.status;
 const revoke=await request('/api/workspace/projects/'+id+'/runners/'+runnerId,{method:'DELETE',cookie});assert.ok(revoke.ok);statuses.revoke=revoke.status;
 const denied=await request(route,{method:'POST',token,body:{}});assert.equal(denied.status,403);statuses.revoked=denied.status;
 console.log(JSON.stringify({status:'passed',scope:'loopback isolated synthetic authorization and data-plane route',statuses,tokenLogged:false,hosted:false},null,2));
} finally {
 child.kill('SIGTERM');
 await Promise.race([once(child,'exit'),delay(3000).then(()=>{if(child.exitCode===null)child.kill('SIGKILL');})]);
}
