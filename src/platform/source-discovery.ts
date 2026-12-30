// Build 14 · source intelligence.
//
// Discovers candidate interactions and durable-effect sites from imported
// source using a small lexer rather than raw regex, so string contents,
// comments and template literals cannot forge call shapes. Every candidate is
// classified as 'static' (derived from syntax position) or 'inferred'
// (derived from naming/flow and never presented as verified runtime truth).
//
// Imported source is untrusted data. The discovery output contains only
// structural facts (methods, paths, identifiers, table names); it never
// echoes free-form source text such as comments or string contents, which
// blocks source-embedded prompt injection from re-entering the platform.

import { createHash } from 'node:crypto';
import { discoverWithAst, type RouterMount } from './ast-discovery.ts';

export interface SourceFile {
  path: string;
  content: string;
}

export interface Candidate {
  kind: 'route' | 'client_call' | 'durable_effect' | 'ui_handler' | 'queue_operation' | 'external_call';
  method?: string | undefined;
  path?: string | undefined;
  file: string;
  line: number;
  classification: 'static' | 'inferred';
  engine?: string | undefined;
  detail: string;
}

export interface DiscoveryResult {
  candidates: Candidate[];
  engines: string[];
}

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 400;
const MAX_CANDIDATES = 2000;

// ---------------------------------------------------------------------------
// Lexer: splits source into tokens with line numbers. Comments and string
// contents are tokenized as opaque values so later matching can require
// code-context ( identifiers and punctuation ), not text inside literals.
// ---------------------------------------------------------------------------

type TokenKind = 'code' | 'string' | 'comment' | 'template';

interface Token {
  kind: TokenKind;
  text: string;
  line: number;
}

function isJsIdentifierStart(char: string): boolean {
  return /[A-Za-z_$]/.test(char);
}

function isJsIdentifierChar(char: string): boolean {
  return /[A-Za-z0-9_$]/.test(char);
}

export function tokenizeJs(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  let line = 1;
  const bump = (text: string) => {
    for (const character of text) if (character === '\n') line += 1;
  };
  while (index < source.length) {
    const char = source[index];
    // Comments
    if (char === '/' && source[index + 1] === '/') {
      const end = source.indexOf('\n', index);
      const text = source.slice(index, end === -1 ? source.length : end);
      tokens.push({ kind: 'comment', text, line });
      bump(text);
      index += text.length;
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2);
      const text = end === -1 ? source.slice(index) : source.slice(index, end + 2);
      tokens.push({ kind: 'comment', text, line });
      bump(text);
      index += text.length;
      continue;
    }
    // Strings
    if (char === '"' || char === "'") {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== char) {
        if (source[cursor] === '\\') cursor += 1;
        if (source[cursor] === '\n') break;
        cursor += 1;
      }
      const text = source.slice(index, Math.min(cursor + 1, source.length));
      tokens.push({ kind: 'string', text, line });
      bump(text);
      index += text.length;
      continue;
    }
    if (char === '`') {
      let cursor = index + 1;
      let depth = 0;
      while (cursor < source.length) {
        if (source[cursor] === '\\') { cursor += 2; continue; }
        if (source[cursor] === '$' && source[cursor + 1] === '{') depth += 1;
        if (source[cursor] === '}' && depth > 0) depth -= 1;
        if (source[cursor] === '`' && depth === 0) break;
        cursor += 1;
      }
      const text = source.slice(index, Math.min(cursor + 1, source.length));
      tokens.push({ kind: 'template', text, line });
      bump(text);
      index += text.length;
      continue;
    }
    // Whitespace and other characters
    if (/\s/.test(char)) {
      bump(char);
      index += 1;
      continue;
    }
    if (isJsIdentifierStart(char)) {
      let cursor = index;
      while (cursor < source.length && isJsIdentifierChar(source[cursor])) cursor += 1;
      tokens.push({ kind: 'code', text: source.slice(index, cursor), line });
      index = cursor;
      continue;
    }
    tokens.push({ kind: 'code', text: char, line });
    index += 1;
  }
  return tokens;
}

// Python: line-oriented structure with decorators and strings; comments and
// string contents are still isolated from code matching.
export function tokenizePython(source: string): Token[] {
  const tokens: Token[] = [];
  let line = 1;
  for (const rawLine of source.split('\n')) {
    const text = rawLine + '\n';
    let index = 0;
    let inString: '"' | "'" | null = null;
    let triple = false;
    let stringStart = 0;
    while (index < text.length) {
      const char = text[index];
      if (inString) {
        if (triple) {
          const closing = inString.repeat(3);
          const end = text.indexOf(closing, index);
          const slice = end === -1 ? text.slice(stringStart) : text.slice(stringStart, end + 3);
          tokens.push({ kind: 'string', text: slice, line });
          index += slice.length;
          if (end !== -1) { inString = null; triple = false; }
          continue;
        }
        if (char === '\\') { index += 2; continue; }
        if (char === inString) {
          tokens.push({ kind: 'string', text: text.slice(stringStart, index + 1), line });
          inString = null; index += 1; continue;
        }
        index += 1;
        continue;
      }
      if ((char === '"' || char === "'") && text.slice(index, index + 3) === char.repeat(3)) {
        inString = char; triple = true; stringStart = index; index += 3; continue;
      }
      if (char === '"' || char === "'") { inString = char; stringStart = index; index += 1; continue; }
      if (char === '#') { tokens.push({ kind: 'comment', text: text.slice(index), line }); break; }
      if (/[A-Za-z_]/.test(char)) {
        let cursor = index;
        while (cursor < text.length && /[A-Za-z0-9_]/.test(text[cursor])) cursor += 1;
        tokens.push({ kind: 'code', text: text.slice(index, cursor), line });
        index = cursor;
        continue;
      }
      if (!/\s/.test(char)) tokens.push({ kind: 'code', text: char, line });
      index += 1;
    }
    line += 1;
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Matching helpers over code tokens only.
// ---------------------------------------------------------------------------

interface CallSite {
  line: number;
  callee: string;      // e.g. "app.get", "db.prepare", "prisma.user.create"
  argumentPreview: string | undefined; // only static-ish literal heads, sanitized
}

function findCallSites(tokens: Token[]): CallSite[] {
  const sites: CallSite[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.kind !== 'code') continue;
    // member chain: ident(.ident)*
    let look = index + 1;
    let chain = token.text;
    while (tokens[look]?.kind === 'code' && tokens[look].text === '.' && tokens[look + 1]?.kind === 'code' && isJsIdentifierStart(tokens[look + 1].text[0])) {
      chain += '.' + tokens[look + 1].text;
      look += 2;
    }
    if (tokens[look]?.kind === 'code' && tokens[look].text === '(') {
      // capture the first argument token (string/template/code) when literal-ish
      const argumentToken = tokens[look + 1];
      const argumentPreview = argumentToken && (argumentToken.kind === 'string' || argumentToken.kind === 'template')
        ? sanitizeLiteral(argumentToken.text)
        : argumentToken?.kind === 'code' && isJsIdentifierStart(argumentToken.text[0])
          ? argumentToken.text
          : undefined;
      sites.push({ line: token.line, callee: chain, argumentPreview });
      index = look;
    }
  }
  return sites;
}

// Reduce a literal to a safe structural head: strip quotes/braces, trim to a
// path-like prefix. Never returns full string contents.
function sanitizeLiteral(raw: string): string | undefined {
  const inner = raw.replace(/^["'`]|["'`]$/g, '');
  if (!inner) return undefined;
  const head = inner.split(/[\s${]/)[0] ?? '';
  const trimmed = head.slice(0, 120);
  return trimmed.length > 0 ? trimmed : undefined;
}

function looksLikePath(value: string): boolean {
  return value.startsWith('/') || value.startsWith(':') || value.startsWith('{') || value.startsWith('<');
}

// ---------------------------------------------------------------------------
// Engine detectors.
// ---------------------------------------------------------------------------

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all']);

const EXPRESS_PATTERN = /^(app|router|server|api)\.(get|post|put|patch|delete|options|head|all)$/;

function detectJsCalls(tokens: Token[], file: string, into: Candidate[]): void {
  for (const site of findCallSites(tokens)) {
    const { callee, argumentPreview, line } = site;
    // Express/Koa/Fastify style route registration.
    const express = EXPRESS_PATTERN.exec(callee);
    if (express && argumentPreview && looksLikePath(argumentPreview)) {
      into.push({ kind: 'route', method: express[2].toUpperCase(), path: argumentPreview, file, line, classification: 'static', engine: 'express', detail: express[2] + ' handler registered at route path' });
      continue;
    }
    // Next.js server actions / route fetch calls: fetch('/api/...')
    if (callee === 'fetch' && argumentPreview && looksLikePath(argumentPreview)) {
      into.push({ kind: 'client_call', path: argumentPreview, file, line, classification: 'static', engine: 'fetch', detail: 'client fetch to API path' });
      continue;
    }
    if (/^axios\.(get|post|put|patch|delete)$/.test(callee) && argumentPreview) {
      into.push({ kind: 'client_call', method: callee.split('.')[1].toUpperCase(), path: argumentPreview, file, line, classification: 'static', engine: 'axios', detail: 'axios client call' });
      continue;
    }
    // SQLite / SQL databases: prepare + execute with SQL keyword inside the literal
    if (/^(db|database|sqlite|conn|connection|knex|sql)\.(prepare|execute|query|run)$/.test(callee) && argumentPreview && /\b(select|insert|update|delete|begin|commit)\b/i.test(argumentPreview)) {
      const verb = /\binsert\b/i.test(argumentPreview) ? 'insert'
        : /\bupdate\b/i.test(argumentPreview) ? 'update'
        : /\bdelete\b/i.test(argumentPreview) ? 'delete'
        : 'query';
      into.push({ kind: 'durable_effect', method: verb.toUpperCase(), path: argumentPreview.split(/\s+/)[0], file, line, classification: 'static', engine: 'sql', detail: 'SQL ' + verb + ' through ' + callee.split('.')[0] });
      continue;
    }
    // Prisma model writes
    const prisma = /^prisma\.([A-Za-z0-9_]+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)$/.exec(callee);
    if (prisma) {
      into.push({ kind: 'durable_effect', method: prisma[2].toUpperCase(), file, line, classification: 'static', engine: 'prisma', detail: 'prisma ' + prisma[1] + '.' + prisma[2] });
      continue;
    }
    // Drizzle writes: db.insert(table).values(...)
    const drizzle = /^db\.(insert|update|delete)$/.exec(callee);
    if (drizzle && argumentPreview && /^[A-Za-z0-9_]+$/.test(argumentPreview)) {
      into.push({ kind: 'durable_effect', method: drizzle[1].toUpperCase(), file, line, classification: 'static', engine: 'drizzle', detail: 'drizzle ' + argumentPreview + ' write' });
      continue;
    }
    // Queues / jobs
    const queue = /^(\w+)\.(enqueue|addJob|send|publish|add|dispatch)$/.exec(callee);
    if (queue && ['queue', 'jobs', 'jobQueue', 'channel', 'bus', 'publisher', 'producer'].includes(queue[1])) {
      into.push({ kind: 'queue_operation', file, line, classification: 'static', engine: 'queue', detail: queue[1] + '.' + queue[2] + ' job publication' });
      continue;
    }
    // Outbox table insert is caught by SQL insert; email/webhook external calls:
    if (/^(email|mailer|mail|webhook|notifier|notifications?)\.(send|deliver|notify)$/.test(callee)) {
      into.push({ kind: 'external_call', file, line, classification: 'inferred', engine: 'notification', detail: callee + ' delivery-side call (delivery never inferred from this alone)' });
    }
  }
  // React interaction handlers: onClick={...} / onSubmit={...} and form submit functions
  for (let index = 0; index < tokens.length - 2; index += 1) {
    const token = tokens[index];
    if (token.kind !== 'code' || !/^(onClick|onSubmit|onChange)$/.test(token.text)) continue;
    if (tokens[index + 1].kind === 'code' && tokens[index + 1].text === '=') {
      into.push({ kind: 'ui_handler', file, line: token.line, classification: 'static', engine: 'react', detail: token.text + ' interaction handler' });
    }
  }
  // Next.js App Router exports: export async function GET|POST|...
  for (let index = 0; index < tokens.length - 3; index += 1) {
    if (tokens[index].kind === 'code' && tokens[index].text === 'export'
      && tokens[index + 2].kind === 'code' && /^(async|function)$/.test(tokens[index + 2].text)
      && tokens[index + 3].kind === 'code' && HTTP_METHODS.has(tokens[index + 3].text.toLowerCase())) {
      into.push({ kind: 'route', method: tokens[index + 3].text.toUpperCase(), file, line: tokens[index].line, classification: 'static', engine: 'nextjs', detail: 'Next.js route handler export' });
    }
  }
}

function detectPythonCalls(tokens: Token[], file: string, into: Candidate[]): void {
  for (let index = 0; index < tokens.length - 3; index += 1) {
    const token = tokens[index];
    if (token.kind !== 'code') continue;
    // FastAPI/Flask decorators: @app.get("/path"), @app.post("/path"), @app.route("/path", methods=[...])
    if (token.text === '@') {
      const owner = tokens[index + 1];
      const dot = tokens[index + 2];
      const method = tokens[index + 3];
      const open = tokens[index + 4];
      const literal = tokens[index + 5];
      if (owner?.kind === 'code' && dot?.kind === 'code' && dot.text === '.' && method?.kind === 'code' && open?.kind === 'code' && open.text === '(') {
        if (HTTP_METHODS.has(method.text) && literal?.kind === 'string') {
          into.push({ kind: 'route', method: method.text.toUpperCase(), path: sanitizeLiteral(literal.text) ?? '', file, line: token.line, classification: 'static', engine: owner.text === 'app' ? 'fastapi' : 'python-web', detail: owner.text + ' route decorator' });
        } else if (method.text === 'route' && literal?.kind === 'string') {
          into.push({ kind: 'route', file, line: token.line, classification: 'static', engine: 'flask', detail: owner.text + '.route decorator' });
        }
      }
      continue;
    }
    // sqlite3 / DB API: conn.execute("INSERT ..."), cursor.execute(...)
    if ((token.text === 'execute' || token.text === 'executemany') && tokens[index + 1]?.kind === 'code' && tokens[index + 1].text === '(' && tokens[index + 2]?.kind === 'string') {
      const preview = sanitizeLiteral(tokens[index + 2].text) ?? '';
      if (/\b(select|insert|update|delete)\b/i.test(preview)) {
        const verb = /\binsert\b/i.test(preview) ? 'INSERT' : /\bupdate\b/i.test(preview) ? 'UPDATE' : /\bdelete\b/i.test(preview) ? 'DELETE' : 'SELECT';
        into.push({ kind: 'durable_effect', method: verb, path: preview.split(/\s+/)[0], file, line: token.line, classification: 'static', engine: 'sql', detail: 'SQL ' + verb.toLowerCase() + ' via execute' });
      }
    }
    // SQLAlchemy session writes
    if (token.text === 'add' && tokens[index + 1]?.kind === 'code' && tokens[index + 1].text === '(') {
      into.push({ kind: 'durable_effect', method: 'INSERT', file, line: token.line, classification: 'inferred', engine: 'sqlalchemy', detail: 'session.add write (inferred from session usage)' });
    }
  }
}

// ---------------------------------------------------------------------------
// Discovery entrypoint.
// ---------------------------------------------------------------------------

export function discoverFromSource(files: SourceFile[]): DiscoveryResult {
  if (files.length > MAX_FILES) throw new Error('Source snapshot exceeds ' + MAX_FILES + ' files');
  const candidates: Candidate[] = [];
  const engines = new Set<string>();
  // Phase A: collect router mounts across the whole snapshot (they may live
  // in different files than the route definitions they prefix).
  const mounts: RouterMount[] = [];
  const knownPaths=new Set(files.map(f=>f.path));
  for (const file of files) {
    if (!file.path.endsWith('.py') && /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file.path)) {
      try { discoverWithAst(file, [], mounts,knownPaths); } catch { /* phase B falls back */ }
    }
  }
  // Phase B: discovery with mount knowledge available.
  for (const file of files) {
    const bytes = Buffer.byteLength(file.content, 'utf8');
    if (bytes > MAX_FILE_BYTES) throw new Error('File ' + file.path + ' exceeds the ' + MAX_FILE_BYTES + ' byte import limit');
    if (file.path.endsWith('.py')) {
      const tokens = tokenizePython(file.content);
      detectPythonCalls(tokens, file.path, candidates);
      if (candidates.some(candidate => candidate.file === file.path)) engines.add('python');
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file.path)) {
      // AST-first for the TypeScript family; the token scanner stays as a
      // fallback for files the parser cannot accept and for other languages.
      let astSucceeded = false;
      try {
        discoverWithAst(file, candidates, mounts,knownPaths);
        astSucceeded = true;
      } catch { /* fall through to the scanner */ }
      if (astSucceeded) {
        engines.add('typescript-ast');
      } else {
        const tokens = tokenizeJs(file.content);
        detectJsCalls(tokens, file.path, candidates);
      }
      if (candidates.some(candidate => candidate.file === file.path)) engines.add('javascript-typescript');
    }
    if (candidates.length > MAX_CANDIDATES) break;
  }
  for (const candidate of candidates) if (candidate.engine) engines.add(candidate.engine);
  return { candidates: candidates.slice(0, MAX_CANDIDATES), engines: [...engines].sort() };
}

// ---------------------------------------------------------------------------
// Snapshot identity: stable digest over normalized file paths + contents.
// ---------------------------------------------------------------------------

export interface SnapshotIdentity {
  digest: string;
  fileCount: number;
  byteCount: number;
}

export function snapshotIdentity(files: SourceFile[]): SnapshotIdentity {
  const normalized = [...files]
    .map(file => ({ path: file.path.replaceAll('\\', '/'), content: file.content.replaceAll('\r\n', '\n') }))
    .sort((left, right) => left.path.localeCompare(right.path));
  const digest = createHash('sha256');
  digest.update('atc-source-snapshot-v1\n');
  digest.update(String(normalized.length) + '\n');
  for (const file of normalized) {
    digest.update(file.path + '\0');
    digest.update(file.content);
    digest.update('\0');
  }
  const byteCount = normalized.reduce((total, file) => total + Buffer.byteLength(file.content, 'utf8'), 0);
  return { digest: digest.digest('hex'), fileCount: normalized.length, byteCount };
}
