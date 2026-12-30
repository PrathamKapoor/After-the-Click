// Bounded source hypotheses. No subprocess, import(), evaluator or database access.
import ts from 'typescript';
import { posix } from 'node:path';
import { createHash } from 'node:crypto';
import type { SourceFile } from './source-discovery.ts';
import type { Provenance } from './onboarding-proposal.ts';
export type Link = {kind:'interaction'|'form'|'client'|'handler'|'worker'|'write'|'transaction'|'retry'|'queue'|'response'|'request'|'dynamic';source:Provenance;label:string};
type Fact={value:string;source:Provenance;database?:string};
type Module={source:ts.SourceFile;digest:string};
type Fn=ts.FunctionDeclaration|ts.ArrowFunction|ts.FunctionExpression;
const lit=(n:ts.Node|undefined)=>n&&(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n))?n.text:undefined;
const idPattern=/^(?:request_?id|idempotency_?key|correlation_?id)$/i;
const ident=/^[a-z_][a-z0-9_]{0,63}$/i;
const unique=(xs:Fact[])=>new Set(xs.map(x=>x.value)).size===1?xs[0]:undefined;
const cleanMessage=(s:string)=>s.length>=4&&s.length<=300&&!/[\x00-\x1f\x7f]/.test(s)&&!/(?:api[_-]?key|password|client[_-]?secret|access[_-]?token|authorization:|bearer\s|(?:gh[pousr]_|github_pat_|sk-proj-)[A-Za-z0-9_-]{12,})/i.test(s);
export function traceOnboarding(files:SourceFile[],route:{method:string;path:string;provenance:Provenance[]}|null) {
  const graph:Link[]=[],uncertainty=new Set<string>();
  // Bound the entire query, including repeated lookups, not just emitted links.
  let visits=0,limited=false;
  const walk=(n:ts.Node,fn:(n:ts.Node)=>void)=>{const stack=[n];while(stack.length){if(++visits>150000){limited=true;return;}const cur=stack.pop()!;fn(cur);const children:ts.Node[]=[];ts.forEachChild(cur,c=>{children.push(c);});for(let i=children.length-1;i>=0;i--)stack.push(children[i]);}};

  const empty=()=>({links:graph,uncertainty:[...uncertainty],promise:undefined as Fact|undefined,correlation:undefined as Fact|undefined,outcome:undefined as Fact|undefined,table:undefined as Fact|undefined});
  if(!route){uncertainty.add('Select one statically resolved POST action before tracing.');return empty();}
  const sources=new Map(files.map(f=>[f.path,f])),modules=new Map<string,Module>();
  function load(path:string){const f=sources.get(path);if(!f||!/[.](mjs|cjs|js|jsx|ts|tsx)$/.test(path))return;
    if(!modules.has(path))modules.set(path,{source:ts.createSourceFile(path,f.content,ts.ScriptTarget.Latest,true),digest:createHash('sha256').update(f.content).digest('hex')});return modules.get(path);}
  function loc(m:Module,n:ts.Node):Provenance{return{file:m.source.fileName,line:m.source.getLineAndCharacterOfPosition(n.getStart(m.source)).line+1,sha256:m.digest};}
  function link(kind:Link['kind'],m:Module,n:ts.Node,label:string){if(graph.length<128)graph.push({kind,source:loc(m,n),label});else uncertainty.add('Source trace truncated.');}
  function resolve(from:string,spec:string){if(!spec.startsWith('./')&&!spec.startsWith('../'))return;
    const p=posix.normalize(posix.join(posix.dirname(from),spec)), hits=[p,...['.mjs','.cjs','.js','.ts','.tsx','.jsx','/index.js','/index.ts'].map(x=>p+x)].filter(x=>sources.has(x));return hits.length===1?hits[0]:undefined;}
  const routeModule=load(route.provenance[0].file);if(!routeModule)return empty();
  const hits:ts.CallExpression[]=[];walk(routeModule.source,n=>{if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text.toUpperCase()===route.method&&lit(n.arguments[0])===route.path&&loc(routeModule,n).line===route.provenance[0].line)hits.push(n);});
  if(hits.length!==1){uncertainty.add('No unique literal route registration linked to handler.');return empty();}
  const hit=hits[0],handler=hit.arguments[1];
  link('interaction',routeModule,hit,route.method+' '+route.path);
  if(hit.arguments.length!==2){uncertainty.add('Middleware chain requires manual review.');return empty();}
  function findFn(m:Module,name:string,exported:boolean):Fn|undefined{
    const found:Fn[]=[];
    for(const s of m.source.statements){if(exported&&!(ts.canHaveModifiers(s)&&ts.getModifiers(s)?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword)))continue;
      if(ts.isFunctionDeclaration(s)&&s.name?.text===name&&s.body)found.push(s);
      if(ts.isVariableStatement(s))for(const d of s.declarationList.declarations){if(ts.isIdentifier(d.name)&&d.name.text===name&&d.initializer&&(ts.isArrowFunction(d.initializer)||ts.isFunctionExpression(d.initializer)))found.push(d.initializer);}
    }return found.length===1?found[0]:undefined;
  }
  function imported(m:Module,name:string){
    for(const s of m.source.statements)if(ts.isImportDeclaration(s)&&ts.isStringLiteral(s.moduleSpecifier)&&!s.importClause?.isTypeOnly){
      const ns=s.importClause?.namedBindings;if(!ns||!ts.isNamedImports(ns))continue;
      for(const el of ns.elements){if(el.name.text!==name||el.isTypeOnly)continue;const file=resolve(m.source.fileName,s.moduleSpecifier.text),dep=file?load(file):undefined;
        if(dep){const fn=findFn(dep,el.propertyName?.text??el.name.text,true);if(fn)return{dep,fn};}}
    }return undefined;
  }
  let hm=routeModule,fn:Fn|undefined;
  if(ts.isFunctionExpression(handler)||ts.isArrowFunction(handler))fn=handler;
  else if(ts.isIdentifier(handler)){fn=findFn(hm,handler.text,false);if(!fn){const h=imported(hm,handler.text);if(h){hm=h.dep;fn=h.fn;}}}
  if(!fn?.body){uncertainty.add('Unresolved handler binding.');return empty();}
  link('handler',hm,fn,'Statically linked handler; runtime reachability unverified.');
  const param=(n:number)=>{const p=fn?.parameters[n]?.name;return p&&ts.isIdentifier(p)?p.text:undefined;};
  const req=param(0),res=param(1),messages:Fact[]=[],ids:Fact[]=[],bodyIds:Fact[]=[],writes:Fact[]=[],updates:Fact[]=[];
  let ambiguousResponse=false;
  const databases=new Map<Module,Map<string,string>>();
  function database(m:Module,owner:ts.Expression){
    if(!ts.isIdentifier(owner))return;
    if(!databases.has(m)){const bindings=new Map<string,string>(),ctors=new Set<string>();
      for(const s of m.source.statements){if(!ts.isImportDeclaration(s)||lit(s.moduleSpecifier)!=='node:sqlite')continue;const names=s.importClause?.namedBindings;
        if(names&&ts.isNamedImports(names))for(const e of names.elements)if((e.propertyName??e.name).text==='DatabaseSync')ctors.add(e.name.text);}
      for(const s of m.source.statements)if(ts.isVariableStatement(s)&&(s.declarationList.flags&ts.NodeFlags.Const))for(const d of s.declarationList.declarations){
        if(!ts.isIdentifier(d.name)||!d.initializer||!ts.isNewExpression(d.initializer)||!ts.isIdentifier(d.initializer.expression)||!ctors.has(d.initializer.expression.text))continue;
        const path=lit(d.initializer.arguments?.[0]);if(path&&/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(sqlite3?|db)$/.test(path))bindings.set(d.name.text,path);}
      databases.set(m,bindings);
    }return databases.get(m)?.get(owner.text);
  }
  function sql(n:ts.Node,m:Module,out:Fact[],role:'write'|'worker'){
    if(!ts.isCallExpression(n)||!ts.isPropertyAccessExpression(n.expression))return;
    const statement=lit(n.arguments[0]);if(!statement)return;
    if(n.expression.name.text==='exec'&&/^(BEGIN(?: IMMEDIATE)?|ROLLBACK|COMMIT)\s*;?$/i.test(statement)){link('transaction',m,n,statement);return;}
    if(n.expression.name.text!=='prepare'||statement.includes(';'))return;
    const match=(role==='write'?/^\s*INSERT\s+(?:OR\s+\w+\s+)?INTO\s+([a-z_]\w*)\b/i:/^\s*UPDATE\s+([a-z_]\w*)\s+SET\b/i).exec(statement);
    // A prepared query alone is not a write site: require a chained run().
    const call=n.parent?.parent;if(!match||!ident.test(match[1])||!ts.isPropertyAccessExpression(n.parent)||n.parent.name.text!=='run'||!call||!ts.isCallExpression(call))return;
    out.push({value:match[1],source:loc(m,n),database:database(m,n.expression.expression)});link(role==='write'?'write':'queue',m,n,(role==='write'?'Prepared INSERT into ':'Worker UPDATE of ')+match[1]);}
  const visited=new Set<Fn>();
  function inspectBody(m:Module,f:Fn,depth:number,root:boolean){if(visited.has(f)||depth>4||visited.size>=32||!f.body)return;visited.add(f);
    const visit=(n:ts.Node):void=>{
      if(++visits>150000){limited=true;return;}
      if(n!==f.body&&ts.isFunctionLike(n))return;
      sql(n,m,writes,'write');
      if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)){const resolved=imported(m,n.expression.text);if(resolved){link('handler',resolved.dep,resolved.fn,'Referenced imported helper; conditional call possible.');inspectBody(resolved.dep,resolved.fn,depth+1,false);}}
      if(ts.isCallExpression(n)&&ts.isElementAccessExpression(n.expression)){link('dynamic',m,n,'Computed dispatch; manually inspect behavior.');uncertainty.add('Computed dispatch cannot prove a complete effect trace.');}
      if(root&&req&&ts.isVariableDeclaration(n)&&ts.isObjectBindingPattern(n.name)&&n.initializer){
        const v=ts.isBinaryExpression(n.initializer)&&n.initializer.operatorToken.kind===ts.SyntaxKind.QuestionQuestionToken?n.initializer.left:n.initializer;
        if(ts.isPropertyAccessExpression(v)&&ts.isIdentifier(v.expression)&&v.expression.text===req&&v.name.text==='body')for(const e of n.name.elements){const name=(e.propertyName??e.name);if(ts.isIdentifier(name)&&idPattern.test(name.text)){bodyIds.push({value:name.text,source:loc(m,e)});link('request',m,e,'Request body property: '+name.text);}}}
      if(root&&res&&ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='json'){
        const receiver=n.expression.expression;let success=false;
        if(ts.isIdentifier(receiver)&&receiver.text===res)success=true;
        if(ts.isCallExpression(receiver)&&ts.isPropertyAccessExpression(receiver.expression)&&ts.isIdentifier(receiver.expression.expression)&&receiver.expression.expression.text===res&&receiver.expression.name.text==='status'){const arg=receiver.arguments[0];if(arg&&ts.isNumericLiteral(arg))success=/^2\d\d$/.test(arg.text);else ambiguousResponse=true;}
        if(success){const x=n.arguments[0];if(!x||!ts.isObjectLiteralExpression(x))ambiguousResponse=true;
          else {const outMessages:Fact[]=[],outIds:Fact[]=[];for(const p of x.properties){
            if(ts.isSpreadAssignment(p)){ambiguousResponse=true;continue;}if(!ts.isPropertyAssignment(p)&&!ts.isShorthandPropertyAssignment(p))continue;
            const key=ts.isIdentifier(p.name)||ts.isStringLiteral(p.name)?p.name.text:undefined;if(!key){ambiguousResponse=true;continue;}
            if(ts.isPropertyAssignment(p)){const v=lit(p.initializer);if(['message','notice','confirmation'].includes(key)&&v&&cleanMessage(v))outMessages.push({value:v,source:loc(m,p)});
              if(/(?:^id$|_id$|Id$)/.test(key)&&!idPattern.test(key)&&(ts.isPropertyAccessExpression(p.initializer)&&/^(?:id|uuid)$/i.test(p.initializer.name.text)||key==='id'&&ts.isIdentifier(p.initializer)))outIds.push({value:key,source:loc(m,p)});}
          }messages.push(...(outMessages.length===1?outMessages:[{value:'',source:loc(m,x)}]));ids.push(...(outIds.length===1?outIds:[{value:'',source:loc(m,x)}]));link('response',m,x,'Literal successful response shape, not proof of a durable effect.');}
        }
      }ts.forEachChild(n,visit);
    };visit(f.body);}
  inspectBody(hm,fn,0,true);
  // Resolve an explicitly spawned local module, never a coincidentally named sibling.
  const spawned=new Set<string>();for(const m of new Set([routeModule,hm])){
    const spawnAliases=new Set<string>();for(const s of m.source.statements){if(!ts.isImportDeclaration(s)||!ts.isStringLiteral(s.moduleSpecifier)||!['node:child_process','child_process'].includes(s.moduleSpecifier.text))continue;const bindings=s.importClause?.namedBindings;if(bindings&&ts.isNamedImports(bindings))for(const e of bindings.elements)if((e.propertyName??e.name).text==='spawn')spawnAliases.add(e.name.text);}
    walk(m.source,n=>{if(!ts.isCallExpression(n)||!ts.isIdentifier(n.expression)||!spawnAliases.has(n.expression.text)||n.arguments[0]?.getText(m.source)!=='process.execPath'||!n.arguments[1]||!ts.isArrayLiteralExpression(n.arguments[1]))return;
      const first=n.arguments[1].elements[0];if(!first)return;let worker:string|undefined;
      if(ts.isCallExpression(first)&&ts.isIdentifier(first.expression)&&first.expression.text==='fileURLToPath'){const url=first.arguments[0];if(url&&ts.isNewExpression(url)&&url.expression.getText(m.source)==='URL'&&url.arguments?.[1]?.getText(m.source)==='import.meta.url')worker=lit(url.arguments[0]);}
      if(worker){const target=resolve(m.source.fileName,worker);if(target){spawned.add(target);link('worker',m,n,'Potential child-process entry: '+target);}else uncertainty.add('Spawned worker source was not selected.');}
    });}
  for(const path of spawned){const m=load(path);if(m)walk(m.source,n=>sql(n,m,updates,'worker'));}
  const updateTables=new Set(updates.filter(x=>x.database).map(x=>x.database+'|'+x.value));
  const shared=writes.filter(w=>w.database&&updateTables.has(w.database+'|'+w.value)),table=unique(shared);
  if(writes.length&&!table)uncertainty.add('Choose an independent observation table; writes alone do not identify the reviewed effect.');
  for(const f of files){if(!/\.(?:js|jsx|ts|tsx|mjs|cjs)$/.test(f.path)||!f.content.includes(route.path))continue;
    const m=load(f.path);if(!m)continue;
    const nearestFn=(n:ts.Node):ts.FunctionLikeDeclaration|undefined=>{for(let p=n.parent;p;p=p.parent)if(ts.isFunctionDeclaration(p)||ts.isFunctionExpression(p)||ts.isArrowFunction(p))return p;};
    const fnName=(fn:ts.FunctionLikeDeclaration|undefined)=>fn?.name&&ts.isIdentifier(fn.name)?fn.name.text:fn?.parent&&ts.isVariableDeclaration(fn.parent)&&ts.isIdentifier(fn.parent.name)?fn.parent.name.text:undefined;
    walk(m.source,n=>{if(!ts.isCallExpression(n)||!ts.isIdentifier(n.expression)||n.expression.text!=='fetch'||lit(n.arguments[0])!==route.path)return;
      const opts=n.arguments[1];const method=opts&&ts.isObjectLiteralExpression(opts)&&!opts.properties.some(ts.isSpreadAssignment)?opts.properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText(m.source)==='method'):undefined;
      if(!method||!ts.isPropertyAssignment(method)||lit(method.initializer)?.toUpperCase()!==route.method)return;
      link('client',m,n,'Literal fetch method and path match the selected action; runtime delivery unverified.');
      const caller=nearestFn(n),name=fnName(caller),outer=caller?nearestFn(caller):undefined;
      const containsCall=(node:ts.Node,identifier:string)=>{let present=false;walk(node,k=>{if(ts.isCallExpression(k)&&ts.isIdentifier(k.expression)&&k.expression.text===identifier)present=true;});return present;};
      if(name&&outer?.body)walk(outer.body,k=>{if(ts.isTryStatement(k)&&k.catchClause&&containsCall(k.tryBlock,name)&&containsCall(k.catchClause.block,name))link('retry',m,k,'The same local request helper is referenced before and after an exception; repeat timing and identity need runtime validation.');});
      const owner=fnName(outer)??name;if(!owner)return;walk(m.source,k=>{if(ts.isJsxAttribute(k)&&ts.isIdentifier(k.name)&&k.name.text==='onSubmit'&&k.initializer&&ts.isJsxExpression(k.initializer)&&k.initializer.expression&&ts.isIdentifier(k.initializer.expression)&&k.initializer.expression.text===owner)link('form',m,k,'JSX submit binding references the matching request function; verify that this page is actually served.');});
    });}
  if(limited){uncertainty.add('Trace traversal budget exhausted; inspect sources manually.');return empty();}
  const word=unique(messages),out=unique(ids);return{links:graph,uncertainty:[...uncertainty],promise:!ambiguousResponse&&word?.value?word:undefined,outcome:!ambiguousResponse&&out?.value?out:undefined,correlation:unique(bodyIds),table};
}
