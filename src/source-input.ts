import { closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';

const maxFileBytes = 256 * 1024;
const maxTotalBytes = 2 * 1024 * 1024;
const maxFiles = 96;
const maxEntries = 4096;
const maxDepth = 12;
const extension = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const excluded = /^(?:\.|node_modules$|bower_components$|dist$|build$|out$|coverage$|target$|vendor$|credentials?(?:[._-]|$)|secrets?(?:[._-]|$)|private[._-]?keys?(?:[._-]|$))/i;
const credentials = /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|sk-proj-)[A-Za-z0-9_-]{15,}|\b(?:api[_-]?key|password|client[_-]?secret|access[_-]?token)\s*[:=]\s*['"][^'"\r\n]{6,}['"]/i;

export const forward = (value: string) => value.replaceAll('\\', '/');
export const hashSource = (value: string) => createHash('sha256').update(value).digest('hex');
export type SourceInput = { file: string; absolute: string; digest: string; text: string };

/** The selected directory is the complete read boundary. This scanner never resolves project dependencies. */
export function readProject(root: string, include?: string[], kind:'source'|'guidance' = 'source') {
  const rootState = lstatSync(root);
  if (!rootState.isDirectory() || rootState.isSymbolicLink()) throw new Error('Select a real source directory.');
  const base = realpathSync(root);
  const selected = include ?? ['.'];
  if (selected.length === 0 || selected.length > maxFiles) throw new Error('Select between 1 and 96 relative source paths.');
  const files = new Map<string, SourceInput>();
  let total = 0;
  let entries = 0;
  let omittedFiles = 0;
  const notices = new Set<string>();
  const contained = (path: string) => {
    const pathFromRoot = relative(base, path);
    return !isAbsolute(pathFromRoot) && pathFromRoot !== '..' && !pathFromRoot.startsWith('..' + sep);
  };
  function walk(path: string, depth: number) {
    if (++entries > maxEntries || depth > maxDepth || files.size >= maxFiles) {
      notices.add('Traversal limit reached. Select a narrower source directory or list of files.');
      return;
    }
    const state = lstatSync(path);
    if (state.isSymbolicLink() || !contained(realpathSync(path))) return;
    if (state.isDirectory()) {
      const dir = opendirSync(path);
      try {
        let item;
        while (entries < maxEntries && files.size < maxFiles && (item = dir.readSync())) {
          if (excluded.test(item.name)) { entries++; continue; }
          if (item.isDirectory() || item.isFile()) walk(resolve(path, item.name), depth + 1);
          else entries++;
        }
      } finally { dir.closeSync(); }
      if (entries >= maxEntries || files.size >= maxFiles) notices.add('Traversal limit reached. Coverage is partial.');
      return;
    }
    if (!state.isFile()) return;
    const relativePath=forward(relative(base,path));
    const guidanceFile = /(?:^|\/)(?:readme|guide|guidance|help)\.md$/i.test(relativePath) ||
      /(?:^|\/)(?:locales?|i18n|translations?)\/[^/]+\.json$/i.test(relativePath) || /(?:^|\/)(?:messages|translations)\.json$/i.test(relativePath);
    if ((kind==='source' && (!extension.test(path) || /\.min\.[cm]?js$/i.test(path))) || (kind==='guidance' && !guidanceFile)) {
      if (/\.(?:py|go|java|rs|rb|php|cs)$/i.test(path)) {
        omittedFiles++;
        notices.add('Unsupported source language omitted. Coverage is partial.');
      }
      return;
    }
    const file = forward(relative(base, path));
    if (files.has(file)) return;
    if (state.size > maxFileBytes || total + state.size > maxTotalBytes) {
      omittedFiles++;
      notices.add('Source size limit reached. Coverage is partial.');
      return;
    }
    const fd = openSync(path, 'r');
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.ino !== state.ino || opened.dev !== state.dev || !contained(realpathSync(path))) {
        omittedFiles++;
        return;
      }
      const available = Math.min(maxFileBytes, maxTotalBytes - total);
      const bytes = Buffer.alloc(Math.min(opened.size, available) + 1);
      let count = 0;
      let received: number;
      while (count < bytes.length && (received = readSync(fd, bytes, count, bytes.length - count, null))) count += received;
      total += count;
      if (count !== opened.size || count > available) {
        omittedFiles++;
        notices.add('A changing or oversized source was omitted.');
        return;
      }
      const content = bytes.subarray(0, count);
      if (content.includes(0)) { omittedFiles++; return; }
      const text = content.toString('utf8');
      if (credentials.test(text)) {
        omittedFiles++;
        notices.add('Source containing a credential-like literal was omitted.');
        return;
      }
      files.set(file, { file, absolute: forward(path), digest: hashSource(text), text });
    } finally { closeSync(fd); }
  }
  for (const choice of selected) {
    if (typeof choice !== 'string' || !choice || choice.length > 512 || isAbsolute(choice) ||
      choice.includes(':') || choice.split(/[\\/]/).includes('..')) {
      throw new Error('Select only relative source paths inside the project.');
    }
    for (const part of choice.split(/[\\/]/)) {
      if (part && part !== '.' && excluded.test(part)) throw new Error('An excluded source path was selected.');
    }
    const path = resolve(base, choice);
    if (!contained(path)) throw new Error('Select only relative source paths inside the project.');
    const parts = relative(base,path).split(sep).filter(Boolean);
    if (parts.length > maxDepth) throw new Error('The selected source path exceeds the traversal depth limit.');
    let current = base;
    for (const part of parts) {
      current = resolve(current,part);
      if (lstatSync(current).isSymbolicLink()) throw new Error('A selected source path traverses a link.');
    }
    walk(path, 0);
  }
  if (!files.size) notices.add('No supported JavaScript or TypeScript source was found.');
  return { base: forward(base), files: [...files.values()].sort((a,b) => a.file.localeCompare(b.file)), notices: [...notices], omittedFiles };
}
