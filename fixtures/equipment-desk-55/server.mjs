// New synthetic offline equipment lending workflow. No external libraries, services or money.
import {createServer} from 'node:http';
import {borrow as checkOut} from './desk.mjs';
const routes=new Map();
const api={post:(p,fn)=>routes.set('POST '+p,fn),get:(p,fn)=>routes.set('GET '+p,fn)};
api.post('/kits/borrow',checkOut);
api.get('/health',(_req,res)=>res.json({ok:true}));
const server=createServer(async(req,raw)=>{
 const send={status(n){raw.statusCode=n;return this;},json(body){raw.setHeader('content-type','application/json');raw.end(JSON.stringify(body));}};
 const handler=routes.get(req.method+' '+req.url);
 if(!handler)return send.status(404).json({error:'Not found'});
 try{let text='';for await(const chunk of req){text+=chunk;if(text.length>4096)return send.status(413).json({error:'Too large'});}
   return handler({body:text?JSON.parse(text):{}},send);
 }catch{return send.status(400).json({error:'Invalid request'});}
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({ready:true,port:server.address().port})));
process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
