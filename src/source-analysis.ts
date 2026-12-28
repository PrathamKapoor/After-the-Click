import { dirname, posix, join } from 'node:path';
import { lstatSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import ts from 'typescript';
import { forward, hashSource, readProject } from './source-input.ts';
import type { SourceInput } from './source-input.ts';
import { discoverGuidance } from './guidance-discovery.ts';

type Kind = 'module' | 'function' | 'class' | 'method' | 'react-component' | 'http-route' | 'event-handler' | 'effect';
type EdgeKind = 'calls' | 'imports' | 'exports' | 'handles' | 'registers' | 'has-effect';
type MarkerKind = 'branch' | 'error-handler' | 'configuration' | 'retry-candidate';
type WorkflowNode = { id: string; label: string; kind: Kind; source: SourceLocation };
type WorkflowEdge = { from: string; to: string; kind: EdgeKind };
type Marker = { kind: MarkerKind; owner: string; label: string; source: SourceLocation };
type Unresolved = { name: string; reason: string; source: SourceLocation };
export type SourceLocation = { file: string; startLine: number; startColumn: number; endLine: number; endColumn: number; digest: string; classification: 'INFERRED' };
export type DraftManifest = { schemaVersion: 1; status: 'DRAFT'; sourceDigest: string; nodes: WorkflowNode[]; edges: WorkflowEdge[] };
export type AnalyseOptions = { include?: string[]; browserActionWrappers?: readonly string[] };
const methods = new Set(['get','post','put','delete','patch','options','head','all']);
const kinds = new Set<EdgeKind>(['calls','imports','exports','handles','registers','has-effect']);
const queueMethods = new Set(['enqueue','addJob','publish','sendMessage']);
const sqliteModules = new Set(['node:sqlite','sqlite3','better-sqlite3','sqlite']);

export const analysisLimitations = [
  'Results are static candidates and carry no runtime observations.',
  'Local relative imports and directly resolvable declarations use only scanned source files.',
  'Dynamic dispatch, reflection, dependency injection and generated queries may remain unresolved.',
  'Framework detection covers HTTP verb calls with literal paths, method/path checks and simple guards inside native HTTP callbacks. Other routing conventions may be missed.',
  'Literal SQL, selected queue methods and HTTP calls identify candidate effects. External services, runtime configuration and state are unavailable.',
  'Direct run calls need an identifiable SQLite receiver. Constant aliases are followed without evaluating source.',
  'Missing files, excluded directories, credential-like literals and traversal limits reduce coverage.'
];

function compiler(files: SourceInput[], base: string) {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext, allowJs: true, noEmit: true, noLib: true, types: [],
    jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler
  };
  const byName = new Map(files.map(file => [file.absolute, file]));
  const aliases: [string,string][] = [];
  try {
    const configFile = join(base,'tsconfig.json');
    const info = lstatSync(configFile);
    if (info.isFile() && !info.isSymbolicLink() && info.size <= 65536) {
      const config = ts.parseConfigFileTextToJson(configFile,readFileSync(configFile,'utf8')).config;
      const paths = config?.compilerOptions?.paths;
      const baseUrl = config?.compilerOptions?.baseUrl ?? '.';
      if (typeof baseUrl === 'string' && !baseUrl.includes('..') && !baseUrl.includes(':') && paths && typeof paths === 'object') {
        for (const [key,targets] of Object.entries(paths)) {
          if (!key.endsWith('/*') || !Array.isArray(targets) || targets.length!==1) continue;
          const target = targets[0];
          if (typeof target !== 'string' || !target.endsWith('/*') || target.includes('..') || target.includes(':')) continue;
          aliases.push([key.slice(0,-1),posix.normalize(posix.join(base,baseUrl,target.slice(0,-1)))+'/']);
        }
      }
    }
  } catch { /* An absent or malformed config leaves imports unresolved. */ }
  const resolution = (specifier: string, importer: string) => {
    const alias = aliases.find(([prefix])=>specifier.startsWith(prefix));
    if (!alias && !/^\.\.?\//.test(specifier)) return undefined;
    const base = alias ? posix.normalize(alias[1]+specifier.slice(alias[0].length)) : posix.normalize(posix.join(posix.dirname(importer),specifier));
    const suffixes = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cjs', '.cts'];
    const possible = [base, base.replace(/\.jsx?$/, '.ts'), base.replace(/\.jsx?$/, '.tsx'),
      base.replace(/\.cjs$/,'.cts'),base.replace(/\.mjs$/,'.mts'),
      ...suffixes.map(ext => base + ext), ...suffixes.filter(Boolean).map(ext => base + '/index' + ext)];
    return possible.find(path => byName.has(path));
  };
  const host: ts.CompilerHost = {
    getSourceFile: (name, languageVersion) => {
      const source = byName.get(forward(name));
      return source ? ts.createSourceFile(source.absolute,source.text,languageVersion,true) : undefined;
    },
    getCurrentDirectory: () => forward(dirname(files[0]?.absolute ?? '.')),
    getDefaultLibFileName: () => 'unused.d.ts',
    getCanonicalFileName: forward,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: name => byName.has(forward(name)),
    readFile: name => byName.get(forward(name))?.text,
    getDirectories: () => [],
    writeFile: () => { throw new Error('Source analysis is read-only.'); },
    resolveModuleNames: (names, importer) => names.map(name => {
      const file = resolution(name, forward(importer));
      return file ? { resolvedFileName: file } : undefined;
    })
  };
  return { program: ts.createProgram(files.map(file => file.absolute),options,host), byName, resolution };
}
const literal = (node?: ts.Node) => node && ts.isStringLiteralLike(node) ? node.text : undefined;
const identifier = (node?: ts.Node) => node && ts.isIdentifier(node) ? node.text : undefined;

function nativeRoute(condition: ts.Expression): string | undefined {
  let method: string | undefined;
  let path: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isParenthesizedExpression(node)) visit(node.expression);
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
        visit(node.left);
        visit(node.right);
      } else if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) {
        for (const [lhs,rhs] of [[node.left,node.right],[node.right,node.left]]) {
          const word = identifier(lhs);
          const value = literal(rhs);
          if (word === 'method' && value && methods.has(value.toLowerCase())) method = value.toUpperCase();
          if (word === 'path' && value?.startsWith('/')) path = value;
        }
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && identifier(node.expression.expression) === 'path' && node.expression.name.text === 'startsWith') {
      const prefix = literal(node.arguments[0]);
      if (prefix?.startsWith('/')) path = prefix + '*';
    }
  }
  visit(condition);
  return method && path ? method + ' ' + path : undefined;
}

function guardedRoute(statement: ts.Statement): string | undefined {
  if (!ts.isIfStatement(statement) || statement.elseStatement) return undefined;
  const exit = ts.isBlock(statement.thenStatement) ? statement.thenStatement.statements.at(-1) : statement.thenStatement;
  if (!exit || (!ts.isThrowStatement(exit) && !ts.isReturnStatement(exit))) return undefined;
  let method: string | undefined;
  let path: string | undefined;
  let request: string | undefined;
  function match(expression: ts.Expression): boolean {
    if (ts.isParenthesizedExpression(expression)) return match(expression.expression);
    if (!ts.isBinaryExpression(expression)) return false;
    if (expression.operatorToken.kind === ts.SyntaxKind.BarBarToken) return match(expression.left) && match(expression.right);
    if (expression.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return false;
    const pairs = [[expression.left,expression.right],[expression.right,expression.left]] as const;
    for (const [receiver, expected] of pairs) {
      if (!ts.isPropertyAccessExpression(receiver) || !ts.isIdentifier(receiver.expression)) continue;
      const value = literal(expected);
      if (!value || (request && request !== receiver.expression.text)) continue;
      const field = receiver.name.text;
      if (field === 'method' && !method && methods.has(value.toLowerCase())) method = value.toUpperCase();
      else if ((field === 'path' || field === 'url') && !path && value.startsWith('/')) path = value;
      else continue;
      request = receiver.expression.text;
      return true;
    }
    return false;
  }
  return match(statement.expression) && method && path ? method + ' ' + path : undefined;
}

function sqlLabel(sql: string): string | undefined {
  const statement = /^\s*(SELECT|INSERT(?:\s+OR\s+\w+)?\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|REPLACE\s+INTO|BEGIN|COMMIT|ROLLBACK)\b(.*)/is.exec(sql);
  if (!statement) return undefined;
  const operation = statement[1].toUpperCase();
  if (['BEGIN','COMMIT','ROLLBACK'].includes(operation)) return 'sql:transaction';
  if (operation.startsWith('CREATE')) return 'sql:schema';
  if (operation === 'SELECT') return 'sql:read:' + (/\bFROM\s+([\w.]+)/i.exec(statement[2])?.[1] ?? 'unknown');
  return 'sql:write:' + (/^\s*([\w.]+)/.exec(statement[2])?.[1] ?? 'unknown');
}

function sqlBatchLabels(sql: string) {
  const labels = new Set<string>();
  let part = '';
  let quote = '';
  const appendLabel = () => {
    const label = sqlLabel(part);
    if (label) labels.add(label);
    part = '';
  };
  for (let i=0;i<sql.length;i++) {
    const ch = sql[i];
    if (quote) {
      part += ch;
      if (ch === quote && sql[i+1] === quote) part += sql[++i];
      else if (ch === quote) quote = '';
    } else if (ch === '-' && sql[i+1] === '-') {
      const newline = sql.indexOf('\n',i+2);
      part += ' ';
      i = newline === -1 ? sql.length : newline;
    } else if (ch === '/' && sql[i+1] === '*') {
      const close = sql.indexOf('*/',i+2);
      part += ' ';
      i = close === -1 ? sql.length : close+1;
    } else if (ch === ';') {
      appendLabel();
    } else {
      if (ch === "'" || ch === '"' || ch === '`' || ch === '[') quote = ch === '[' ? ']' : ch;
      part += ch;
    }
  }
  appendLabel();
  return [...labels];
}

export function analyseProject(root: string, options: AnalyseOptions = {}) {
  const started = performance.now();
  const input = readProject(root,options.include);
  const documents = readProject(root,options.include,'guidance');
  const { program, byName, resolution } = compiler(input.files,input.base);
  const checker = program.getTypeChecker();
  function constValue(expression?: ts.Expression) {
    if (!expression || !ts.isIdentifier(expression)) return undefined;
    const symbol = checker.getSymbolAtLocation(expression);
    const resolved = symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const row = resolved?.valueDeclaration;
    return row && ts.isVariableDeclaration(row) && ts.isVariableDeclarationList(row.parent) &&
      row.parent.flags & ts.NodeFlags.Const ? row.initializer : undefined;
  }
  function sqlLiteral(expression?: ts.Expression, depth = 0): string | undefined {
    if (!expression || depth >= 16) return undefined;
    if (ts.isParenthesizedExpression(expression)) return sqlLiteral(expression.expression,depth+1);
    return literal(expression) ?? sqlLiteral(constValue(expression),depth+1);
  }
  function sqliteImport(expr: ts.Expression): boolean {
    const relative = ts.isPropertyAccessExpression(expr) ? expr.expression : expr;
    const symbol = checker.getSymbolAtLocation(relative);
    const declaration = symbol?.declarations?.[0];
    if (!declaration || (!ts.isImportSpecifier(declaration) && !ts.isImportClause(declaration) && !ts.isNamespaceImport(declaration))) return false;
    let enclosing: ts.Node = declaration;
    while (enclosing.parent && !ts.isImportDeclaration(enclosing)) enclosing = enclosing.parent;
    const name = ts.isImportDeclaration(enclosing) && literal(enclosing.moduleSpecifier);
    if (!name || !sqliteModules.has(name)) return false;
    const imported = ts.isImportSpecifier(declaration)
      ? (declaration.propertyName ?? declaration.name).text
      : ts.isPropertyAccessExpression(expr) ? expr.name.text : undefined;
    return imported === undefined || /^(?:Database|DatabaseSync|open)$/i.test(imported);
  }
  function sqliteReceiver(expr: ts.Expression, depth = 0): boolean {
    if (depth >= 16) return false;
    if (ts.isParenthesizedExpression(expr) || ts.isAwaitExpression(expr)) return sqliteReceiver(expr.expression,depth+1);
    if (ts.isNewExpression(expr) || ts.isCallExpression(expr)) return sqliteImport(expr.expression);
    if (!ts.isIdentifier(expr)) return false;
    const alias = constValue(expr);
    if (alias) return sqliteReceiver(alias,depth+1);
    const declaration = checker.getSymbolAtLocation(expr)?.valueDeclaration;
    return declaration && ts.isParameter(declaration)
      ? /^(?:db|database|sqlite|ledger|store)$/i.test(expr.text)
      : false;
  }
  const components = new Map<string,WorkflowNode>();
  const declarations = new Map<ts.Node,WorkflowNode>();
  const edges = new Map<string,WorkflowEdge>();
  const entryPoints: WorkflowNode[] = [];
  const effects: WorkflowNode[] = [];
  const markers: Marker[] = [];
  const unresolved: Unresolved[] = [];
  const prepared = new Map<ts.Node,WorkflowNode>();
  const sourceDigest = hashSource(JSON.stringify([...input.files,...documents.files].map(({file,digest})=>[file,digest])));
  const moduleId = (file: string) => file + '#module';
  const sourceLocation = (node: ts.Node): SourceLocation => {
    const script = node.getSourceFile();
    const file = byName.get(script.fileName)!;
    const start = script.getLineAndCharacterOfPosition(node.getStart(script));
    const end = script.getLineAndCharacterOfPosition(Math.max(node.getStart(script),node.getEnd()-1));
    return { file: file.file, startLine: start.line+1, startColumn: start.character+1, endLine:end.line+1,
      endColumn:end.character+1,digest:file.digest,classification:'INFERRED' };
  };
  function add(node: ts.Node, name: string, kind: Kind, forceId?: string) {
    const source = sourceLocation(node);
    let id = forceId ?? source.file + '#' + name;
    if (components.has(id)) id += '@' + source.startLine + ':' + source.startColumn;
    const detail = { id, label:name, kind, source };
    components.set(id,detail);
    declarations.set(node,detail);
    return detail;
  }
  const edge = (from: WorkflowNode, to: WorkflowNode, kind: EdgeKind) => {
    edges.set(JSON.stringify([from.id,to.id,kind]),{from:from.id,to:to.id,kind});
  };
  const issue = (node: ts.Node, name: string, reason: string) => {
    if (unresolved.length < 512) unresolved.push({name,reason,source:sourceLocation(node)});
  };
  function discover(node: ts.Node, scope: string) {
    let next = scope;
    const qualifies = (name: string) => scope ? scope + '.' + name : name;
    const exported = (declaration: ts.Node, item: WorkflowNode) => {
      const modifiers = ts.canHaveModifiers(declaration) && ts.getModifiers(declaration);
      if (modifiers && modifiers.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
        edge(components.get(moduleId(item.source.file))!,item,'exports');
      }
    };
    if (ts.isSourceFile(node)) add(node,'module','module',moduleId(byName.get(node.fileName)!.file));
    else if (ts.isFunctionDeclaration(node) && node.name) {
      const name = qualifies(node.name.text);
      const kind = /^[A-Z]/.test(node.name.text) && /\.[jt]sx$/i.test(node.getSourceFile().fileName) && hasJsx(node) ? 'react-component' : 'function';
      exported(node,add(node,name,kind));
      next = name;
    } else if (ts.isClassDeclaration(node) && node.name) {
      next = qualifies(node.name.text);
      exported(node,add(node,next,'class'));
    } else if ((ts.isMethodDeclaration(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) || ts.isConstructorDeclaration(node)) {
      next = qualifies(ts.isConstructorDeclaration(node) ? 'constructor' : node.name.getText().replace(/^['"]|['"]$/g,''));
      add(node,next,'method');
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      next = qualifies(node.name.text);
      const kind = /^[A-Z]/.test(node.name.text) && /\.[jt]sx$/i.test(node.getSourceFile().fileName) && hasJsx(node.initializer)
        ? 'react-component' : 'function';
      const detail = add(node,next,kind);
      declarations.set(node.initializer,detail);
      if (ts.isVariableStatement(node.parent.parent)) exported(node.parent.parent,detail);
    } else if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent) &&
      ts.isReturnStatement(node.parent.parent) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      next = qualifies(node.name.text);
      declarations.set(node.initializer,add(node,next,'function'));
    }
    ts.forEachChild(node,child=>discover(child,next));
  }
  function hasJsx(node: ts.Node): boolean {
    return ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) ||
      Boolean(ts.forEachChild(node,child=>hasJsx(child) || undefined));
  }
  for (const script of program.getSourceFiles()) discover(script,'');

  function target(expr: ts.Expression, call?: ts.CallExpression | ts.NewExpression) {
    if (call) {
      const declaration = checker.getResolvedSignature(call)?.declaration;
      if (declaration && declarations.has(declaration)) return declarations.get(declaration);
    }
    const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(expr) ? expr.name : expr);
    if (!symbol) return undefined;
    const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    return resolved.valueDeclaration ? declarations.get(resolved.valueDeclaration) : undefined;
  }
  function addEntry(node: ts.Node, label: string, kind: 'http-route' | 'event-handler', owner: WorkflowNode, callback?: ts.Expression) {
    const entry = add(node,label,kind,sourceLocation(node).file + '#' + (kind==='http-route'?'route:':'handler:') + label);
    entryPoints.push(entry);
    edge(owner,entry,'registers');
    const resolved = callback && target(callback);
    if (resolved) edge(entry,resolved,'handles');
    if (!resolved && callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) declarations.set(callback,entry);
    return entry;
  }
  function objectRoute(node?: ts.Expression) {
    if (!node || !ts.isObjectLiteralExpression(node)) return undefined;
    const fields = new Map(node.properties.flatMap(property => ts.isPropertyAssignment(property) ?
      [[identifier(property.name) ?? literal(property.name), property.initializer] as const] : []));
    const verb = literal(fields.get('method'));
    const path = literal(fields.get('url') ?? fields.get('path'));
    if (!verb || !methods.has(verb.toLowerCase()) || !path?.startsWith('/')) return undefined;
    return { label:verb.toUpperCase()+' '+path, handler:fields.get('handler') };
  }
  function dependency(node: ts.Node, owner: WorkflowNode, name: string, kind: 'imports' | 'exports') {
    const match = resolution(name,node.getSourceFile().fileName);
    const source = match ? byName.get(match) : undefined;
    if (source) edge(owner,components.get(moduleId(source.file))!,kind);
    else issue(node,name,/^\./.test(name) ? 'relative source unavailable' : 'external dependency');
  }
  function nativeRequestBlock(node: ts.Block) {
    let block = node;
    while (ts.isTryStatement(block.parent) && block.parent.tryBlock === block && ts.isBlock(block.parent.parent)) {
      block = block.parent.parent;
    }
    const callback = block.parent;
    if ((!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) || !ts.isCallExpression(callback.parent)) return false;
    const wrapper = callback.parent.expression;
    return (ts.isPropertyAccessExpression(wrapper) ? wrapper.name.text : identifier(wrapper)) === 'createServer';
  }
  function scan(node: ts.Node, current: WorkflowNode) {
    let owner = declarations.get(node) ?? current;
    if (ts.isBlock(node) && nativeRequestBlock(node)) {
      for (const statement of node.statements) {
        scan(statement,owner);
        const opened = guardedRoute(statement);
        if (opened) owner = addEntry(statement,opened,'http-route',current);
      }
      return;
    }
    const effect = (label: string) => {
      const source = sourceLocation(node);
      const item = add(node,label,'effect',source.file + '#effect:' + source.startLine + ':' + source.startColumn + ':' + label);
      effects.push(item);
      edge(owner,item,'has-effect');
      if (ts.isCallExpression(node) && ts.isVariableDeclaration(node.parent) && node.parent.initializer===node) {
        prepared.set(node.parent,item);
      }
    };
    const mark = (kind: MarkerKind,label: string) => markers.push({kind,label,owner:owner.id,source:sourceLocation(node)});
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const name = literal(node.moduleSpecifier);
      if (name) dependency(node,owner,name,ts.isImportDeclaration(node) ? 'imports' : 'exports');
    } else if (ts.isExportSpecifier(node) && !node.parent.parent.moduleSpecifier) {
      const declaration = checker.getExportSpecifierLocalTargetSymbol(node)?.valueDeclaration;
      const exported = declaration && declarations.get(declaration);
      if (exported) edge(owner,exported,'exports');
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left)) {
      const {left,right} = node;
      if (/^on(?:click|change|submit|input|keydown|load)$/.test(left.name.text)) {
        addEntry(node,left.name.text,'event-handler',owner,right);
      }
      const receiver = left.expression;
      if ((identifier(receiver)==='module' && left.name.text==='exports') || identifier(receiver)==='exports' ||
        (ts.isPropertyAccessExpression(receiver) && identifier(receiver.expression)==='module' && receiver.name.text==='exports')) {
        const exported = target(right);
        if (exported) edge(owner,exported,'exports');
      }
    }
    if (ts.isIfStatement(node)) {
      mark('branch','Conditional branch');
      const route = nativeRoute(node.expression);
      if (route) owner = addEntry(node,route,'http-route',owner);
    } else if (ts.isConditionalExpression(node) || ts.isSwitchStatement(node)) mark('branch','Conditional branch');
    else if (ts.isCatchClause(node)) mark('error-handler','Catch block');
    else if (ts.isThrowStatement(node)) mark('error-handler','Throw statement');
    if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && identifier(node.expression.expression)==='process' && node.expression.name.text==='env') mark('configuration',node.name.text);
    if (ts.isPropertyAccessExpression(node) && /retry|backoff/i.test(node.name.text)) mark('retry-candidate',node.name.text);
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && /^on[A-Z]/.test(node.name.text)
      && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
      addEntry(node,node.name.text,'event-handler',owner,node.initializer.expression);
    }
    if (ts.isNewExpression(node)) {
      const callee = target(node.expression,node);
      if (callee?.kind === 'method') edge(owner,callee,'calls');
    }
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const method = ts.isPropertyAccessExpression(expr) ? expr.name.text : identifier(expr);
      const first = literal(node.arguments[0]);
      const sql = ts.isPropertyAccessExpression(expr) && ['prepare','query','exec','run'].includes(method ?? '')
        ? sqlLiteral(node.arguments[0]) : undefined;
      const sqlCall = ts.isPropertyAccessExpression(expr) && (method === 'prepare' || method === 'query' ||
        (method === 'exec' && (sqliteReceiver(expr.expression) || sql !== undefined)) ||
        (method === 'run' && sqliteReceiver(expr.expression)));
      const callee = target(expr,node);
      if (callee) edge(owner,callee,'calls');
      if (method && /retry|backoff/i.test(method)) mark('retry-candidate',method);
      if (method === 'require' && first) dependency(node,owner,first,'imports');
      const route = method === 'route' && objectRoute(node.arguments[0]);
      const receiverName = ts.isPropertyAccessExpression(expr) ? identifier(expr.expression) : undefined;
      const receiverValue = ts.isPropertyAccessExpression(expr) ? constValue(expr.expression) : undefined;
      const supportedRouter = receiverValue && ts.isCallExpression(receiverValue) &&
        /^(?:fastify|express|Router)$/.test(identifier(receiverValue.expression) ?? '');
      if (ts.isPropertyAccessExpression(expr) && method && methods.has(method) && first?.startsWith('/') && node.arguments.length >= 2
          && (supportedRouter || /^(?:app|router|server|fastify)$/.test(receiverName ?? '')) && method!=='get' ||
          ts.isPropertyAccessExpression(expr) && method==='get' && first?.startsWith('/') && node.arguments.length>=2 && supportedRouter) {
        addEntry(node,method.toUpperCase()+' '+first,'http-route',owner,node.arguments.at(-1));
      } else if (route) {
        addEntry(node,route.label,'http-route',owner,route.handler);
      } else if (method === 'addEventListener' && first && node.arguments[1]) {
        addEntry(node,first,'event-handler',owner,node.arguments[1]);
      } else if (method && first && options.browserActionWrappers?.includes(method) && node.arguments[1]) {
        addEntry(node,method+':'+first,'event-handler',owner,node.arguments[1]);
      } else if (method === 'fetch' || (ts.isPropertyAccessExpression(expr) && identifier(expr.expression) === 'axios' && methods.has(method ?? ''))) {
        effect('http:request');
      } else if (sqlCall) {
        if (sql === undefined) issue(node,method ?? 'sql call','statement unavailable or dynamic');
        else if (method === 'exec') sqlBatchLabels(sql).forEach(effect);
        else {
          const label = sqlLabel(sql);
          if (label) effect(label);
        }
      } else if (method && ts.isPropertyAccessExpression(expr) && queueMethods.has(method)) effect('queue:enqueue');
      else if (!callee && (ts.isElementAccessExpression(expr) || expr.kind === ts.SyntaxKind.ImportKeyword ||
        (method === 'require' && !first))) {
        issue(node,'dynamic call','possible runtime target unavailable');
      }
    }
    ts.forEachChild(node,child=>scan(child,owner));
  }
  for (const script of program.getSourceFiles()) {
    scan(script,declarations.get(script)!);
    if (program.getSyntacticDiagnostics(script).length) issue(script,'syntax diagnostics','parse errors limit analysis');
  }
  for (const script of program.getSourceFiles()) {
    const routeFile = /^src\/app\/(.*?)(?:\/)?route\.[cm]?[jt]s$/.exec(byName.get(script.fileName)!.file);
    if (routeFile) {
      const routePath = '/' + routeFile[1].replace(/\([^/]+\)\//g,'');
      for (const statement of script.statements) {
        if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
          for (const specifier of statement.exportClause.elements) {
            const verb=specifier.name.text;
            if (!methods.has(verb.toLowerCase()) || verb!==verb.toUpperCase()) continue;
            const symbol=checker.getExportSpecifierLocalTargetSymbol(specifier);
            const handler=(symbol && (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol))?.valueDeclaration;
            const detail=handler && declarations.get(handler);
            const entry=addEntry(specifier,verb+' '+routePath,'http-route',declarations.get(script)!);
            if (detail) edge(entry,detail,'handles');
            else issue(specifier,verb+' '+routePath,'exported handler unavailable');
          }
        }
        if (ts.isVariableStatement(statement) && ts.getModifiers(statement)?.some(mod=>mod.kind===ts.SyntaxKind.ExportKeyword)) {
          for (const declaration of statement.declarationList.declarations) {
            const verb=identifier(declaration.name);
            if (!verb || verb!==verb.toUpperCase() || !methods.has(verb.toLowerCase())) continue;
            const entry=addEntry(declaration,verb+' '+routePath,'http-route',declarations.get(script)!);
            const detail=declarations.get(declaration) ?? (declaration.initializer && target(declaration.initializer));
            if (detail) edge(entry,detail,'handles');
            else issue(declaration,verb+' '+routePath,'exported handler unavailable');
          }
        }
        if (ts.isFunctionDeclaration(statement) && statement.name && methods.has(statement.name.text.toLowerCase()) &&
          statement.name.text===statement.name.text.toUpperCase() &&
          ts.getModifiers(statement)?.some(mod=>mod.kind===ts.SyntaxKind.ExportKeyword)) {
          const entry=addEntry(statement,statement.name.text+' '+routePath,'http-route',declarations.get(script)!);
          const detail=declarations.get(statement);
          if (detail) edge(entry,detail,'handles');
        }
      }
    }
    function secondPass(node: ts.Node, owner: WorkflowNode) {
      owner=declarations.get(node) ?? owner;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const expr=node.expression;
        if (expr.name.text==='get' && ts.isIdentifier(expr.expression) && node.arguments.length===1 &&
          /\.method\b/.test(node.arguments[0].getText()) && /\.pathname\b/.test(node.arguments[0].getText())) {
          let parent: ts.Node | undefined=node;
          while (parent && !ts.isSourceFile(parent)) {
            if ((ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) && ts.isCallExpression(parent.parent) &&
              /(?:^|\.)createServer$/.test(parent.parent.expression.getText())) break;
            parent=parent.parent;
          }
          const declaration=checker.getSymbolAtLocation(expr.expression)?.valueDeclaration;
          const map=declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
          const entries=map && ts.isNewExpression(map) && identifier(map.expression)==='Map' ? map.arguments?.[0] : undefined;
          if (parent && !ts.isSourceFile(parent) && entries && ts.isArrayLiteralExpression(entries)) {
            for (const row of entries.elements) {
              if (!ts.isArrayLiteralExpression(row) || row.elements.length!==2) continue;
              const label=literal(row.elements[0]);
              if (!label || !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \//.test(label)) continue;
              const handler=target(row.elements[1] as ts.Expression);
              const entry=addEntry(row,label,'http-route',owner);
              if (handler) edge(entry,handler,'handles');
              else issue(row,label,'map-dispatched handler unavailable');
            }
          }
        }
        if (expr.name.text==='run' && ts.isIdentifier(expr.expression)) {
          const declaration=checker.getSymbolAtLocation(expr.expression)?.valueDeclaration;
          const targetEffect=declaration && prepared.get(declaration);
          if (targetEffect) edge(owner,targetEffect,'has-effect');
        }
      }
      ts.forEachChild(node,child=>secondPass(child,owner));
    }
    secondPass(script,declarations.get(script)!);
  }
  const nodes = [...components.values()];
  const links = [...edges.values()];
  const manifest: DraftManifest = {schemaVersion:1,status:'DRAFT',sourceDigest,nodes,edges:links};
  return {sourceDigest, guidance:discoverGuidance([...input.files,...documents.files],sourceDigest), files:input.files.map(({file,digest,text})=>({file,digest,lines:text.split(/\r?\n/).length})),
    components:nodes, edges:links, entryPoints, effects, markers, unresolved, notices:input.notices,
    omittedFiles:input.omittedFiles, limitations:analysisLimitations, paths:candidatePaths(entryPoints,effects,links),
    manifest, elapsedMs:performance.now()-started};
}

function candidatePaths(entries: WorkflowNode[], effects: WorkflowNode[], edges: WorkflowEdge[]) {
  const reachableEffects = new Set(effects.map(item=>item.id));
  const outgoing = new Map<string,string[]>();
  for (const edge of edges.filter(link=>['calls','handles','has-effect'].includes(link.kind))) {
    const children = outgoing.get(edge.from) ?? [];
    children.push(edge.to);
    outgoing.set(edge.from,children);
  }
  const paths: { path: string[]; classification: 'INFERRED' }[] = [];
  let budget = 2048;
  function traverse(path: string[]) {
    if (--budget < 0 || path.length > 8 || paths.length >= 64) return;
    const current = path.at(-1)!;
    if (reachableEffects.has(current)) paths.push({ path, classification:'INFERRED' });
    else for (const el of outgoing.get(current) ?? []) if (!path.includes(el)) traverse([...path,el]);
  }
  for (const entry of entries) traverse([entry.id]);
  return paths;
}

/** Explicitly pin reviewed labels and edges to an inventory of actual source locations. */
export function confirmManifest(report: ReturnType<typeof analyseProject>, draft: DraftManifest) {
  if (!draft || draft.schemaVersion !== 1 || draft.status !== 'DRAFT' || draft.sourceDigest !== report.sourceDigest) {
    throw new Error('The source changed or the draft is invalid. Analyse it again before confirming.');
  }
  if (!Array.isArray(draft.nodes) || !Array.isArray(draft.edges) || draft.nodes.length > report.components.length ||
    draft.edges.length > report.edges.length + 96) throw new Error('The draft exceeds the review limits.');
  const available = new Map(report.components.map(node=>[node.id,node]));
  const seen = new Set<string>();
  const nodes = draft.nodes.map(node => {
    const original = available.get(node?.id);
    if (!original || seen.has(node.id) || typeof node.label !== 'string' || !node.label.trim() || node.label.length > 160) {
      throw new Error('The draft contains an unknown, repeated or invalid node.');
    }
    seen.add(node.id);
    return {...original,label:node.label.trim()};
  });
  const edgeList = new Set<string>();
  const edges = draft.edges.map(edge => {
    const id = JSON.stringify([edge?.from,edge?.to,edge?.kind]);
    if (!seen.has(edge?.from) || !seen.has(edge?.to) || !kinds.has(edge?.kind) || edgeList.has(id)) {
      throw new Error('The draft contains an invalid edge.');
    }
    edgeList.add(id);
    return {from:edge.from,to:edge.to,kind:edge.kind};
  });
  return {schemaVersion:1,status:'CONFIRMED' as const,sourceDigest:report.sourceDigest,nodes,edges};
}

export type ArchitectureOracle = { components: string[]; calls: [string,string][]; entries: string[]; effects: string[];
  componentLines: Record<string,number>; effectLocations: Record<string,string>; entryLocations: Record<string,string>;
  additionalReferences?: string[] };
export function scoreArchitecture(report: ReturnType<typeof analyseProject>, oracle: ArchitectureOracle) {
  function measure(expected: string[], generated: string[]) {
    const remainder = new Map<string,number>();
    for (const item of expected) remainder.set(item,(remainder.get(item) ?? 0)+1);
    const matched: string[] = [];
    const incorrect: string[] = [];
    for (const item of generated) {
      const count = remainder.get(item) ?? 0;
      if (count > 0) {
        matched.push(item);
        remainder.set(item,count-1);
      } else incorrect.push(item);
    }
    const missing = [...remainder].flatMap(([item,count])=>Array<string>(count).fill(item));
    const tp = matched.length;
    const fp = incorrect.length;
    const fn = missing.length;
    const precision = tp + fp ? tp / (tp + fp) : null;
    const recall = tp + fn ? tp / (tp + fn) : null;
    const f1 = 2 * tp + fp + fn ? 2 * tp / (2 * tp + fp + fn) : null;
    return {tp,fp,fn,precision,recall,f1,matched,missing,incorrect};
  }
  const functions = report.components.filter(item=>['function','class','method','react-component'].includes(item.kind));
  const references = [...functions.map(item=>item.id+'@'+item.source.startLine),
    ...report.effects.map(item=>item.label+'@'+item.source.file+':'+item.source.startLine),
    ...report.entryPoints.map(item=>item.label+'@'+item.source.file+':'+item.source.startLine)];
  const expectedReferences = [...Object.entries(oracle.componentLines).map(([key,line])=>key+'@'+line),
    ...Object.entries(oracle.effectLocations).map(([key,line])=>key+'@'+line),
    ...Object.entries(oracle.entryLocations).map(([key,line])=>key+'@'+line),...(oracle.additionalReferences ?? [])];
  return {
    components:measure(oracle.components,functions.map(item=>item.id)),
    calls:measure(oracle.calls.map(link=>JSON.stringify(link)),report.edges.filter(edge=>edge.kind==='calls').map(edge=>JSON.stringify([edge.from,edge.to]))),
    entries:measure(oracle.entries,report.entryPoints.map(item=>item.label)),
    effects:measure(oracle.effects,report.effects.map(item=>item.label)),
    sourceLocations:measure(expectedReferences,references)
  };
}
