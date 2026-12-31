import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const runScript = (name, args, cwd = root) =>
  spawnSync(process.execPath, [join(root, 'scripts', name), ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
  });

function initSyntheticRepo(dir) {
  const repo = join(dir, 'repo');
  mkdirSync(repo, { recursive: true });
  const git = (...args) =>
    execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', '--local', 'user.email', 'synthetic@example.invalid');
  git('config', '--local', 'user.name', 'Synthetic CI test');
  git('config', '--local', 'commit.gpgsign', 'false');
  mkdirSync(join(repo, 'examples', 'ci'), { recursive: true });
  const fixture = readFileSync(join(root, 'examples/ci/retry-app.mjs'), 'utf8');
  writeFileSync(join(repo, 'examples/ci/retry-app.mjs'), fixture);
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(repo, 'examples/ci/retry-app.mjs'), fixture + '\n// noop\n');
  git('add', '.');
  git('commit', '-qm', 'head');
  const head = git('rev-parse', 'HEAD');
  return { repo, base, head, git };
}

test('workflow files use clean LF endings, read-only permissions, and no secrets', () => {
  for (const name of ['verify.yml', 'verify-linux-judge.yml', 'release-gate.yml']) {
    const raw = readFileSync(join(root, '.github/workflows', name));
    assert.equal(raw.includes(0x0d), false, `${name} must not contain CR bytes`);
    assert.equal(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf, false, `${name} must not have BOM`);
    assert.equal(raw[raw.length - 1], 0x0a, `${name} must end with LF`);
    const text = raw.toString('utf8');
    assert.match(text, /permissions:\n  contents: read\n/);
    assert.match(text, /persist-credentials: false/);
    assert.doesNotMatch(text, /\bsecrets\./);
  }
});

// Small evaluator for the GitHub Actions expression subset used in the
// release-gate job `if` conditions: !, ==, !=, &&, ||, parentheses, boolean
// and string literals, and the inputs.* / github.event_name references the
// workflow actually uses. It evaluates the real checked-in condition text.
function tokenize(expression) {
  const tokens = [];
  let i = 0;
  while (i < expression.length) {
    const ch = expression[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch; let j = i + 1, value = '';
      while (j < expression.length && expression[j] !== quote) { value += expression[j]; j++; }
      tokens.push({ type: 'string', value }); i = j + 1; continue;
    }
    if (expression.startsWith('&&', i) || expression.startsWith('||', i)) { tokens.push({ type: 'op', value: expression.slice(i, i + 2) }); i += 2; continue; }
    if (expression.startsWith('==', i) || expression.startsWith('!=', i)) { tokens.push({ type: 'op', value: expression.slice(i, i + 2) }); i += 2; continue; }
    if ('!()'.includes(ch)) { tokens.push({ type: ch === '!' ? 'not' : ch }); i++; continue; }
    if (/[A-Za-z_]/.test(ch)) { let j = i; while (j < expression.length && /[A-Za-z0-9_.]/.test(expression[j])) j++; tokens.push({ type: 'ident', value: expression.slice(i, j) }); i = j; continue; }
    if (/[0-9]/.test(ch)) { let j = i; while (j < expression.length && /[0-9]/.test(expression[j])) j++; tokens.push({ type: 'number', value: Number(expression.slice(i, j)) }); i = j; continue; }
    throw new Error('Unsupported expression character: ' + ch);
  }
  return tokens;
}
function parseIf(expression, ctx) {
  const tokens = tokenize(expression); let pos = 0;
  const peek = () => tokens[pos];
  const advance = () => tokens[pos++];
  const expect = (type) => { const t = advance(); if (t.type !== type) throw new Error('Expected ' + type + ' got ' + JSON.stringify(t)); return t; };
  const resolve = (name) => {
    const parts = name.split('.');
    let value = ctx;
    for (const part of parts) { if (value === null || value === undefined || typeof value !== 'object') return undefined; value = value[part]; }
    return value;
  };
  const parseOr = () => {
    let left = parseAnd();
    while (peek() && peek().type === 'op' && peek().value === '||') { advance(); left = left || parseAnd(); }
    return left;
  };
  const parseAnd = () => {
    let left = parseNot();
    while (peek() && peek().type === 'op' && peek().value === '&&') { advance(); left = left && parseNot(); }
    return left;
  };
  const parseNot = () => {
    if (peek() && peek().type === 'not') { advance(); return !parseNot(); }
    return parseComparison();
  };
  const parseComparison = () => {
    let left = parsePrimary();
    if (peek() && peek().type === 'op' && (peek().value === '==' || peek().value === '!=')) {
      const op = advance().value; const right = parsePrimary();
      left = op === '==' ? left == right : left != right;
    }
    return left;
  };
  const parsePrimary = () => {
    const t = peek();
    if (t.type === '(') { advance(); const v = parseOr(); expect(')'); return v; }
    if (t.type === 'not') return !parseNot();
    if (t.type === 'ident') { advance(); if (t.value === 'true') return true; if (t.value === 'false') return false; return resolve(t.value); }
    if (t.type === 'string') { advance(); return t.value; }
    if (t.type === 'number') { advance(); return t.value; }
    throw new Error('Unexpected token: ' + JSON.stringify(t));
  };
  const value = parseOr();
  if (pos !== tokens.length) throw new Error('Trailing tokens in ' + expression);
  return Boolean(value);
}
function extractIfs(text) {
  const ifs = {}; let currentJob = null;
  for (const raw of text.split('\n')) {
    const job = raw.match(/^  ([A-Za-z0-9_-]+):\s*$/);
    if (job) currentJob = job[1];
    const ifm = raw.match(/^    if: \$\{\{ ([^}]+) \}\}$/);
    if (ifm && currentJob) ifs[currentJob] = ifm[1];
  }
  return ifs;
}
function gateContext(eventName, authorized) {
  const ctx = {};
  if (eventName !== undefined) ctx.github = { event_name: eventName };
  if (authorized !== undefined) ctx.inputs = { authorized_disposable_target: authorized };
  return ctx;
}

test('release-gate.yml gates release-evidence on workflow_call and gates local-check on select-gate', () => {
  const text = readFileSync(join(root, '.github/workflows/release-gate.yml'), 'utf8');
  const ifs = extractIfs(text);
  assert.ok(ifs['not-authorized'], 'not-authorized job has an if condition');
  assert.ok(ifs['release-evidence'], 'release-evidence job has an if condition');
  // Real expression evaluation (the audit's @actions/expressions semantics):
  // direct pull_request / any unapproved trigger refuses; an approved
  // reusable caller (any caller event) reaches the evidence job.
  const cases = [
    ['direct pull request, no approval', 'pull_request', undefined, true, false],
    ['direct push, no approval', 'push', undefined, true, false],
    ['workflow_dispatch caller, no approval', 'workflow_dispatch', undefined, true, false],
    ['workflow_call caller push, approved', 'push', true, false, true],
    ['workflow_call caller dispatch, approved', 'workflow_dispatch', true, false, true],
    ['workflow_call caller pull_request, approved', 'pull_request', true, false, true],
    ['workflow_call caller, denied', 'push', false, true, false],
  ];
  for (const [label, eventName, authorized, expectNotAuth, expectEvidence] of cases) {
    const ctx = gateContext(eventName, authorized);
    const notAuth = parseIf(ifs['not-authorized'], ctx);
    const evidence = parseIf(ifs['release-evidence'], ctx);
    assert.equal(notAuth, expectNotAuth, label + ': not-authorized');
    assert.equal(evidence, expectEvidence, label + ': release-evidence');
    assert.notEqual(notAuth, evidence, label + ': jobs are mutually exclusive');
  }
  assert.match(text, /fetch-depth: 0/);
  assert.match(text, /- name: Select trusted baseline gate and policy\n        id: select-gate\n/);
  assert.match(
    text,
    /- name: Retain comparison qualification at exact revisions\n        id: local-check\n        if: always\(\) && steps\.select-gate\.outcome == 'success'\n/,
  );
  assert.match(text, /if: always\(\) && steps\.local-check\.outcome == 'success'/);
  // Ensure test/build52-consumer-workflow.test.mjs anchors stay intact
  const header = '      - name: Collect, compare and enforce reviewed promises\n        shell: bash\n        run: |\n';
  assert.ok(text.split(header)[1]?.includes('\n      - name: Retain comparison'));
});

test('check-release-artifact validates preflight policy digest and rejects tampering or outside policy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-ci-artifact-'));
  try {
    const base = 'a'.repeat(40);
    const head = 'b'.repeat(40);
    const policyBytes = readFileSync(join(root, 'examples/ci/release-policy.json'));
    const policyDigest = createHash('sha256').update(policyBytes).digest('hex');
    const ev = join(dir, 'ev');
    mkdirSync(ev);
    const preflight = {
      version: 1,
      policyDigest,
      exit: 11,
      decision: 'incompatible',
      reasons: ['base: declaration absent'],
      targetLaunches: 0,
      verdict: null,
      declarations: { base: { revision: base }, head: { revision: head } },
    };
    writeFileSync(join(ev, 'preflight-result.json'), JSON.stringify(preflight));
    writeFileSync(
      join(ev, 'summary.md'),
      '## Verification not executed\n\nincompatible: base: declaration absent. No target launched, no behavioral verdict.\n',
    );
    const ok = runScript('check-release-artifact.mjs', [ev, base, head, '--policy', 'examples/ci/release-policy.json']);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).policyChecked, true);

    const wrongPolicy = runScript('check-release-artifact.mjs', [ev, base, head, '--policy', 'examples/ci/release-policy-warning.json']);
    assert.equal(wrongPolicy.status, 3);

    const outsidePolicy = join(dir, 'outside.json');
    writeFileSync(outsidePolicy, policyBytes);
    const escaped = runScript('check-release-artifact.mjs', [ev, base, head, '--policy', outsidePolicy]);
    assert.equal(escaped.status, 3);

    const badSummary = join(ev, 'summary.md');
    writeFileSync(badSummary, '## Verification not executed\n\nTampered.\n');
    assert.equal(runScript('check-release-artifact.mjs', [ev, base, head]).status, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check-release-artifact rejects dangling receipt.json symlink in nonexecution directory', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-ci-symlink-'));
  try {
    const base = 'a'.repeat(40);
    const head = 'b'.repeat(40);
    const ev = join(dir, 'ev');
    mkdirSync(ev);
    writeFileSync(
      join(ev, 'preflight-result.json'),
      JSON.stringify({
        version: 1,
        exit: 11,
        decision: 'unsupported',
        reasons: ['Missing runtime'],
        targetLaunches: 0,
        verdict: null,
        declarations: { base: { revision: base }, head: { revision: head } },
      }),
    );
    writeFileSync(
      join(ev, 'summary.md'),
      '## Verification not executed\n\nunsupported: Missing runtime. No target launched, no behavioral verdict.\n',
    );
    try {
      symlinkSync(join(dir, 'nonexistent-receipt.json'), join(ev, 'receipt.json'));
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
        t.skip('OS does not permit unprivileged symlinks');
        return;
      }
      throw err;
    }
    const r = runScript('check-release-artifact.mjs', [ev, base, head]);
    assert.equal(r.status, 3, 'dangling receipt.json symlink must not fall through to preflight');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('atc-release-gate fails closed on duplicate options, invalid targetPath segments, missing collectorPath, and escaped policy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-ci-release-'));
  try {
    const { repo, base, head } = initSyntheticRepo(dir);
    const policy = JSON.parse(readFileSync(join(root, 'examples/ci/release-policy.json'), 'utf8'));
    const trust = join(dir, 'trust');
    mkdirSync(trust);

    // Duplicate --policy with empty string
    const dupPolicy = runScript('atc-release-gate.mjs', [
      '--repo', repo, '--base', base, '--head', head,
      '--policy', '', '--policy', 'examples/ci/release-policy.json',
      '--out', join(dir, 'out-dup'),
    ]);
    assert.equal(dupPolicy.status, 2);

    // Duplicate --withhold-candidate
    const dupWithhold = runScript('atc-release-gate.mjs', [
      '--repo', repo, '--base', base, '--head', head,
      '--policy', 'examples/ci/release-policy.json',
      '--withhold-candidate', '--withhold-candidate',
      '--out', join(dir, 'out-dup-w'),
    ]);
    assert.equal(dupWithhold.status, 2);

    // Invalid targetPath with ./ or //
    for (const [label, targetPath] of [['dot', './examples/ci/retry-app.mjs'], ['empty', 'examples//ci/retry-app.mjs']]) {
      const pFile = join(trust, `bad-${label}.json`);
      writeFileSync(pFile, JSON.stringify({ ...policy, targetPath }));
      const r = runScript('atc-release-gate.mjs', [
        '--repo', repo, '--base', base, '--head', head,
        '--policy', pFile, '--trusted-policy-root', trust,
        '--out', join(dir, `out-${label}`),
      ]);
      assert.equal(r.status, 2, `${label} targetPath must fail`);
    }

    // Empty collectorPath
    const emptyCollector = join(trust, 'empty-collector.json');
    writeFileSync(emptyCollector, JSON.stringify({ ...policy, collectorPath: '' }));
    assert.equal(
      runScript('atc-release-gate.mjs', [
        '--repo', repo, '--base', base, '--head', head,
        '--policy', emptyCollector, '--trusted-policy-root', trust,
        '--out', join(dir, 'out-empty-col'),
      ]).status,
      2,
    );

    // Policy escaping trusted root
    const outside = join(dir, 'outside-policy.json');
    writeFileSync(outside, JSON.stringify(policy));
    assert.equal(
      runScript('atc-release-gate.mjs', [
        '--repo', repo, '--base', base, '--head', head,
        '--policy', outside, '--trusted-policy-root', trust,
        '--out', join(dir, 'out-escape'),
      ]).status,
      2,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('atc-consumer-gate fails closed on escaped/oversized policy and writes zero-execution preflight when declarations are absent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atc-ci-consumer-'));
  try {
    const { repo, base, head } = initSyntheticRepo(dir);
    const trust = join(dir, 'trust');
    mkdirSync(trust);
    const policy = JSON.parse(readFileSync(join(root, 'examples/ci/release-policy.json'), 'utf8'));
    const consumerPolicy = {
      ...policy,
      consumerContract: { version: 1, path: 'atc.json', prerequisites: ['node24', 'sqlite'] },
    };

    const outside = join(dir, 'outside.json');
    writeFileSync(outside, JSON.stringify(consumerPolicy));
    assert.equal(
      runScript('atc-consumer-gate.mjs', [
        '--repo', repo, '--base', base, '--head', head,
        '--policy', outside, '--trusted-policy-root', trust,
        '--out', join(dir, 'out-escape'),
      ]).status,
      2,
    );

    const big = join(trust, 'big.json');
    writeFileSync(big, JSON.stringify({ ...consumerPolicy, pad: 'x'.repeat(70000) }));
    assert.equal(
      runScript('atc-consumer-gate.mjs', [
        '--repo', repo, '--base', base, '--head', head,
        '--policy', big, '--trusted-policy-root', trust,
        '--out', join(dir, 'out-big'),
      ]).status,
      2,
    );

    const valid = join(trust, 'policy.json');
    writeFileSync(valid, JSON.stringify(consumerPolicy));
    const out = join(dir, 'out-incompat');
    const r = runScript('atc-consumer-gate.mjs', [
      '--repo', repo, '--base', base, '--head', head,
      '--policy', valid, '--trusted-policy-root', trust,
      '--out', out,
    ]);
    assert.equal(r.status, 11, r.stderr);
    const preflight = JSON.parse(readFileSync(join(out, 'preflight-result.json'), 'utf8'));
    assert.equal(preflight.decision, 'incompatible');
    assert.equal(preflight.targetLaunches, 0);
    assert.equal(preflight.verdict, null);
    assert.equal(preflight.exit, 11);
    assert.equal(preflight.declarations.base.revision, base);
    assert.equal(preflight.declarations.head.revision, head);
    assert.equal(preflight.declarations.base.sha256, null);
    assert.equal(preflight.declarations.head.sha256, null);

    // Cross-check produced nonexecution evidence with check-release-artifact.mjs
    const checked = runScript('check-release-artifact.mjs', [out, base, head]);
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(JSON.parse(checked.stdout).behavioralVerdict, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
