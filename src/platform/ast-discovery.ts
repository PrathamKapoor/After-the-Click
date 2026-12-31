// Phase 2 · AST-based discovery for JavaScript/TypeScript.
//
// Uses the TypeScript compiler's parser (the same parser tsconfig-driven
// builds use) instead of the token-level scanner. The AST resolves:
//   - call shapes with argument kinds (string literal vs identifier vs object)
//   - variable declarations of express routers and their mounts
//   - imported handler bindings (module + name, classified as inferred across
//     file boundaries because cross-file resolution is not runtime truth)
//   - dynamically computed member access (app[method](...) -> inferred)
// Python files keep the token scanner; TypeScript files always prefer this
// module and fall back to the scanner only if parsing is impossible.
import ts from 'typescript';
import {posix} from 'node:path';
import type { Candidate, SourceFile } from './source-discovery.ts';

export interface RouterMount {
  variableName: string;
  basePath: string;
  file: string; // where the router variable is declared, not where it was mounted
  importer?: string;
}

export function discoverWithAst(file: SourceFile, candidates: Candidate[], mounts: RouterMount[], knownPaths: ReadonlySet<string> = new Set([file.path])): void {
  const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, file.path.endsWith('.tsx') ? ts.ScriptKind.TSX : file.path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const localRouters = new Set<string>();
  const localWrappers = new Set<string>();
  const mountsSeen = new Set<string>();
  const bindings=new Map<string,{name:string;path:string}|null>();
  const exportedLocals=new Set<string>;
  // Immutable literal constants: const PATH = '/x' used later as a route path.
  // These are never reassigned (const) and the initializer is a string
  // literal, so the binding is provably static.
  const literalConstants = new Map<string,string>();
  for(const st of source.statements){
    if(ts.isVariableStatement(st)&&st.modifiers?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword))for(const d of st.declarationList.declarations)if(ts.isIdentifier(d.name))exportedLocals.add(d.name.text);
    if(ts.isExportDeclaration(st)&&!st.moduleSpecifier&&st.exportClause&&ts.isNamedExports(st.exportClause))for(const d of st.exportClause.elements)if(!d.propertyName||d.propertyName.text===d.name.text)exportedLocals.add(d.name.text);
    if(!ts.isImportDeclaration(st)||!ts.isStringLiteral(st.moduleSpecifier))continue;
    const spec=st.moduleSpecifier.text, names=st.importClause?.namedBindings;
    if(st.importClause?.name)bindings.set(st.importClause.name.text,null); // default/re-export chains need review
    if(!names||!ts.isNamedImports(names))continue;
    const base=posix.normalize(posix.join(posix.dirname(file.path),spec));
    const paths=spec.startsWith('.')?[...new Set([base,...['.ts','.tsx','.js','.mjs','.cjs','/index.ts','/index.js'].map(s=>base+s)])].filter(p=>knownPaths.has(p)):[];
    for(const e of names.elements)bindings.set(e.name.text,paths.length===1&&!e.isTypeOnly&&!st.importClause?.isTypeOnly?{name:(e.propertyName??e.name).text,path:paths[0]}:null);
  }


  const joinPath = (base: string | undefined, route: string | undefined): string | undefined => {
    if (!base) return route;
    if (!route) return base;
    const left = base.endsWith('/') ? base.slice(0, -1) : base;
    const right = route.startsWith('/') ? route : '/' + route;
    return left === '' ? right : left + (right === '/' ? '' : right);
  };

  const stringArg = (node: ts.CallExpression, index: number): string | undefined => {
    const argument = node.arguments[index];
    if (argument && ts.isStringLiteral(argument)) return argument.text;
    if (argument && ts.isNoSubstitutionTemplateLiteral(argument)) return argument.text;
    if (argument && ts.isIdentifier(argument)) {
      const literal = literalConstants.get(argument.text);
      if (literal) return literal;
    }
    return undefined;
  };

  const visit = (node: ts.Node): void => {
    // Collect immutable literal constants (const PATH = '/x') for static route-path resolution.
    if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer && ts.isStringLiteral(declaration.initializer)) {
          literalConstants.set(declaration.name.text, declaration.initializer.text);
        }
      }
    }
    // JSX interaction handlers: <form onSubmit={...}> / <button onClick={...}>
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && /^(onClick|onSubmit|onChange)$/.test(node.name.text)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      candidates.push({ kind: 'ui_handler', file: file.path, line, classification: 'static', engine: 'react', detail: node.name.text + ' interaction handler (AST)' });
    }
    // Next.js App Router: export async function GET(...) — and exported
    // arrow/const bindings like export const POST = async (...) => {...}.
    if (ts.isFunctionDeclaration(node) && node.name && /^(get|post|put|patch|delete|options|head|all)$/i.test(node.name.text) && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      candidates.push({ kind: 'route', method: node.name.text.toUpperCase(), file: file.path, line, classification: 'static', engine: 'nextjs', detail: 'Next.js route handler export' });
    }
    if (ts.isVariableStatement(node) && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && /^(get|post|put|patch|delete|options|head|all)$/i.test(declaration.name.text)) {
          const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          candidates.push({ kind: 'route', method: declaration.name.text.toUpperCase(), file: file.path, line, classification: 'static', engine: 'nextjs', detail: 'Next.js route handler export (const binding)' });
        }
      }
    }
    // const router = express.Router() — record router variables.
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)) {
      const init = node.initializer;
      const chain = init.expression.getText(source);
      if (/\.Router$/.test(chain) || chain === 'Router') {
        if (ts.isIdentifier(node.name)) localRouters.add(node.name.text);
      }
    }
    // app.use('/prefix', router) — record mounts for path resolution.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const member = node.expression.name.text;
      if (member === 'use' && node.arguments.length >= 2 && ts.isStringLiteral(node.arguments[0]) && ts.isIdentifier(node.arguments[1])) {
        const mountKey = node.arguments[1].text + '@' + node.arguments[0].text;
        if (!mountsSeen.has(mountKey)) {
          mountsSeen.add(mountKey);
          const local=node.arguments[1].text, binding=bindings.get(local);
          if(binding!==null){const target={variableName:binding?.name??local,basePath:node.arguments[0].text,file:binding?.path??file.path,importer:file.path};
            if(!mounts.some(m=>m.variableName===target.variableName&&m.basePath===target.basePath&&m.file===target.file&&m.importer===target.importer))mounts.push(target);}
        }
      }
    }
    // Call expressions generally.
    if (ts.isCallExpression(node)) {
      handleCall(node);
    }
    ts.forEachChild(node, visit);
  };

  const handleCall = (node: ts.CallExpression): void => {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    // Bare fetch('/api/x')
    if (ts.isIdentifier(node.expression) && node.expression.text === 'fetch') {
      const pathArg = stringArg(node, 0);
      if (pathArg) {
        candidates.push({ kind: 'client_call', path: pathArg, file: file.path, line, classification: 'static', engine: 'fetch', detail: 'client fetch (AST)' });
        return;
      }
    }
    // Dynamically registered routes: app['post']('/x') or app[variable]('/x')
    if (ts.isElementAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
      const elementOwner = node.expression.expression.text;
      const index = node.expression.argumentExpression;
      const methodKnown = index && ts.isStringLiteral(index) ? index.text.toUpperCase() : undefined;
      const pathArg = stringArg(node, 0);
      candidates.push({
        kind: 'route',
        method: methodKnown,
        path: pathArg,
        file: file.path,
        line,
        classification: 'inferred',
        engine: 'dynamic-registration',
        detail: 'dynamically registered route on ' + elementOwner + (methodKnown ? '' : ' (method computed at runtime)')
      });
      return;
    }
    if (ts.isPropertyAccessExpression(node.expression)) {
      // Chained Express route registration: app.route('/x').post(handler).
      // route() creates a route for a fixed path; the method call on it is a
      // provably static registration when the path is a string literal.
      const innerCall = node.expression.expression;
      if (ts.isCallExpression(innerCall)
        && ts.isPropertyAccessExpression(innerCall.expression)
        && innerCall.expression.name.text === 'route') {
        const routePath = stringArg(innerCall, 0);
        const memberName = node.expression.name.text;
        if (routePath && /^(get|post|put|patch|delete|options|head|all)$/i.test(memberName)) {
          candidates.push({
            kind: 'route',
            method: memberName.toUpperCase(),
            path: routePath,
            file: file.path,
            line,
            classification: 'static',
            engine: 'express-route-chain',
            detail: 'app.route(' + routePath + ').' + memberName + ' handler'
          });
          return;
        }
      }
      const ownerName = ts.isIdentifier(node.expression.expression) ? node.expression.expression.text : undefined;
      const memberName = node.expression.name.text;
      const rootName: string | undefined = (() => {
        let current: ts.Expression = node.expression;
        while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) current = current.expression;
        return ts.isIdentifier(current) ? current.text : undefined;
      })();
      const pathArg = stringArg(node, 0);
      // Indirect client wrapper: api.post('/x') where api is a local client
      // binding — inferred, never confused with a server route registration.
      if (ownerName && (localWrappers.has(ownerName)||ownerName==='axios') && /^(get|post|put|patch|delete)$/.test(memberName) && pathArg) {
        candidates.push({ kind: 'client_call', method: memberName.toUpperCase(), path: pathArg, file: file.path, line, classification: 'inferred', engine: 'client-wrapper', detail: ownerName + '.' + memberName + ' via local client wrapper (backend target not statically proven)' });
        return;
      }
      if (ownerName && /^(get|post|put|patch|delete|options|head|all)$/.test(memberName) && pathArg) {
        const isRouter = localRouters.has(ownerName);
        const uniqueBases = [...new Set(mounts.filter(mount => mount.variableName === ownerName && mount.file===file.path && (mount.importer===file.path||exportedLocals.has(ownerName!))).map(mount => mount.basePath))];
        const base = isRouter ? (uniqueBases.length ? uniqueBases : [undefined]) : [undefined];
        // An identifier in the handler position is a named binding whose body
        // lives elsewhere: the route registration is static, the resolved
        // behaviour is not.
        const handlerBinding = node.arguments.find(argument => ts.isIdentifier(argument));
        for (const mountBase of base) {
          candidates.push({
            kind: 'route',
            method: memberName.toUpperCase(),
            path: joinPath(mountBase, pathArg),
            file: file.path,
            line,
            classification: 'static',
            engine: isRouter ? 'express-router' : 'express',
            detail: (isRouter ? 'router ' : 'app ') + memberName + ' handler'
              + (mountBase !== undefined ? ' under mount ' + mountBase : '')
              + (isRouter && uniqueBases.length === 0 ? ' (mount path unknown in this snapshot)' : '')
              + (handlerBinding ? ' · delegates to handler binding ' + (handlerBinding as ts.Identifier).text + ' (cross-file body not resolved by static analysis)' : '')
          });
        }
        return;
      }
      // db.prepare('INSERT ...'), knex('table').insert(...)
      if (memberName === 'prepare' && pathArg && /\b(select|insert|update|delete|begin|commit)\b/i.test(pathArg)) {
        const verb = /\binsert\b/i.test(pathArg) ? 'INSERT' : /\bupdate\b/i.test(pathArg) ? 'UPDATE' : /\bdelete\b/i.test(pathArg) ? 'DELETE' : 'SELECT';
        const table = /(?:into|update|from)\s+([A-Za-z0-9_]+)/i.exec(pathArg)?.[1];
        candidates.push({ kind: 'durable_effect', method: verb, path: table, file: file.path, line, classification: 'static', engine: 'sql', detail: 'SQL ' + verb.toLowerCase() + (table ? ' on ' + table : '') + ' through prepare (AST)' });
        return;
      }
      // prisma.<model>.<write>()
      if (rootName === 'prisma' && /^(create|createMany|update|updateMany|upsert|delete|deleteMany)$/.test(memberName)) {
        const model = ts.isPropertyAccessExpression(node.expression.expression) ? node.expression.expression.name.text : undefined;
        candidates.push({ kind: 'durable_effect', method: memberName.toUpperCase(), file: file.path, line, classification: 'static', engine: 'prisma', detail: 'prisma ' + (model ?? '<model>') + '.' + memberName + ' (AST)' });
        return;
      }
      // drizzle: db.insert(table).values(...)
      if (ownerName === 'db' && /^(insert|update|delete)$/.test(memberName) && node.arguments.length >= 1) {
        const table = ts.isIdentifier(node.arguments[0]) ? node.arguments[0].text : undefined;
        candidates.push({ kind: 'durable_effect', method: memberName.toUpperCase(), file: file.path, line, classification: 'static', engine: 'drizzle', detail: 'drizzle ' + (table ?? '<table>') + ' write (AST)' });
        return;
      }
      // transaction-scoped writes: tx.insert(...), trx('table').insert(...)
      if ((ownerName === 'tx' || ownerName === 'trx') && node.arguments.length >= 1 && ts.isIdentifier(node.arguments[0])) {
        const table = node.arguments[0].text;
        const isWrite = /^(insert|update|delete)$/.test(memberName) || memberName === 'into';
        candidates.push({
          kind: 'durable_effect',
          method: /^(insert|update|delete)$/.test(memberName) ? memberName.toUpperCase() : undefined,
          file: file.path,
          line,
          classification: 'inferred',
          engine: 'sql',
          detail: 'transaction-scoped write on ' + table + ' via ' + ownerName + '.' + memberName + ' (inferred; inside a transaction binding)'
        });
        if (!isWrite) { /* still recorded as inferred transactional operation */ }
        return;
      }
      // fetch('/api/x') handled at bare-identifier level below.
      if (ownerName === 'axios' && /^(get|post|put|patch|delete)$/.test(memberName) && pathArg) {
        candidates.push({ kind: 'client_call', method: memberName.toUpperCase(), path: pathArg, file: file.path, line, classification: 'static', engine: 'axios', detail: 'axios client call (AST)' });
        return;
      }
      // queue publications
      if (ownerName && /^(enqueue|addJob|send|publish|add|dispatch)$/.test(memberName) && ['queue', 'jobs', 'jobQueue', 'channel', 'bus', 'publisher', 'producer'].includes(ownerName)) {
        candidates.push({ kind: 'queue_operation', file: file.path, line, classification: 'static', engine: 'queue', detail: ownerName + '.' + memberName + ' job publication (AST)' });
        return;
      }
    }
  };

  const collectWrappers = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)) {
      // const api = createClient() / axios.create() / ky.create()
      const chain = node.initializer.expression.getText(source);
      if (ts.isIdentifier(node.name) && /(create|Client|client)/.test(chain)) localWrappers.add(node.name.text);
    }
    ts.forEachChild(node, collectWrappers);
  };
  collectWrappers(source);
  visit(source);
}
