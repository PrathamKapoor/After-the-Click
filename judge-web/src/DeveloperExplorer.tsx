import { useState, useRef } from 'react';

type Family = {
  id: string;
  name: string;
  mode: 'LIVE' | 'RECORDED' | 'LOCAL CLI';
  tone: 'good' | 'warn' | 'muted';
  summary: string;
  promise: string;
  outcome: string;
  command: string;
  jumpTo?: string;
};

const families: Family[] = [
  {
    id: 'workshop',
    name: 'Workshop registration',
    mode: 'LIVE',
    tone: 'good',
    summary: 'Runs fresh disposable SQLite ledgers right here on this deployment with zero login.',
    promise: 'At most one booking and one confirmation job per logical retry.',
    outcome: 'A vs B: both show success, confirmation jobs jump 1 → 2 (Regression). Withhold readback → Unresolved.',
    command: 'node scripts/atc-device.mjs start',
    jumpTo: '#workbench'
  },
  {
    id: 'cooked',
    name: 'Cooked order processing',
    mode: 'RECORDED',
    tone: 'warn',
    summary: 'Pinned local experiment (9016008) with lost first reply and simulated INR debit ledger.',
    promise: 'At most one pickup ticket for the same checkout intent.',
    outcome: 'A: 1 ticket / ₹699 (simulated). B: 2 tickets / ₹1,398 (simulated). C: Unknown. D: 1 / ₹699 repaired.',
    command: 'node scripts/verify-cooked-journey-receipt.mjs',
    jumpTo: '#cooked-journey'
  },
  {
    id: 'library',
    name: 'Library reservation replay',
    mode: 'RECORDED',
    tone: 'warn',
    summary: 'Synchronized trace and independent readback across reference and candidate runs.',
    promise: 'At most one persisted reservation record per retry.',
    outcome: 'Verified recorded trace with explicit event alignment and readback checks.',
    command: 'node scripts/capture-library-replay.mjs',
    jumpTo: '#library-replay'
  },
  {
    id: 'commerce',
    name: 'Independent commerce (checkout.py)',
    mode: 'LOCAL CLI',
    tone: 'muted',
    summary: 'Real Git A/B/C policy-bound remediation gate with negative-control contamination checks.',
    promise: 'At most one purchase for the same customer and request_id.',
    outcome: 'A-A exit 0 · A-B exit 10 (Regression) · B-C exit 0 · A-C exit 0 · Withheld exit 11.',
    command: 'node --test test/commerce-remediation.test.mjs'
  },
  {
    id: 'equipment',
    name: 'Equipment desk (equipment-desk-55)',
    mode: 'LOCAL CLI',
    tone: 'muted',
    summary: 'Cross-file AST onboarding discovering routes, workers, SQL writes, and user promises (source set includes panel.tsx so its trace is present).',
    promise: 'Nine semantic proposal fields (still require human review before execution).',
    outcome: 'Stale source approval returns HTTP 409; historical findings stay intact.',
    command: 'node scripts/atc.mjs discover fixtures/equipment-desk-55 package.json server.mjs desk.mjs panel.tsx'
  },
  {
    id: 'async',
    name: 'Async documents & StudyPilot',
    mode: 'LOCAL CLI',
    tone: 'muted',
    summary: 'Out-of-order worker events and portable failure schedules across healthy, fault, and withheld cases. The 42 portable controls are reservation/document fixtures (7 schedules x 2 targets x 3 variants); StudyPilot evidence is kept separate.',
    promise: 'At most one durable effect regardless of retry or delayed delivery order.',
    outcome: 'Reservation/document portable matrix: 42/42 controls exercised (recorded, local). StudyPilot: separate local evidence only, not a hosted integration claim.',
    command: 'node scripts/verify-portable-failures.mjs'
  }
];

const exitCodes = [
  { code: '0', label: 'Supported in tested scope (strict)', detail: 'Every required reviewed obligation passed with complete authoritative readback under strict policy. Under advisory/warn policy the outer exit can still be 0 while the evaluator verdict is contradicted (10) or unresolved (11) — read the evaluator verdict and gate decision together; exit code is the policy decision, not evidence support.' },
  { code: '10', label: 'Contradicted (Regression)', detail: 'At least one reviewed obligation was refuted by independent durable records.' },
  { code: '11', label: 'Unresolved (Abstention)', detail: 'Missing, withheld, partial, or conflicting evidence. Never silently treated as safe.' },
  { code: '2', label: 'Invalid input / refused', detail: 'Malformed scope, missing approval, unconfirmed reset, or unsupported runtime.' },
  { code: '3', label: 'Receipt / integrity mismatch', detail: 'Altered receipt bytes, policy mismatch, or broken revision binding.' },
  { code: '4', label: 'Infrastructure failure', detail: 'Runner or collector failed to execute the authorized schedule cleanly.' }
];

const obligationSample = `{
  "schemaVersion": 1,
  "project": "independent-commerce",
  "action": "checkout",
  "policy": "retry",
  "adapter": "python-http-sqlite-commerce-1",
  "targetPath": "checkout.py",
  "collectorPath": "examples/ci/commerce-collector.mjs",
  "gate": { "contradicted": "fail", "unresolved": "fail" },
  "reviewed": {
    "requiredCases": [{ "scenario": "retry", "repetition": 1 }],
    "retryWindowMs": 10000,
    "obligations": [{
      "id": "one-purchase",
      "semanticVersion": "1.0.0",
      "effect": "purchase",
      "unit": "record",
      "text": "At most one purchase for the same checkout intent",
      "predicate": { "kind": "lte", "value": 1 }
    }]
  },
  "sourceMapping": [{
    "obligationId": "one-purchase",
    "path": "checkout.py",
    "line": 54,
    "promise": "Checkout completed"
  }]
}`;

export default function DeveloperExplorer({ onRunWorkshop }: { onRunWorkshop: () => void }) {
  const [tab, setTab] = useState<'families' | 'obligations' | 'impact' | 'exits' | 'reproduce'>('families');
  const [copied, setCopied] = useState<string | null>(null);

  const tabList: { id: typeof tab; label: string }[] = [
    { id: 'families', label: 'Application families' },
    { id: 'obligations', label: 'Obligations & AST' },
    { id: 'impact', label: 'Release impact' },
    { id: 'exits', label: 'Exit codes & trust' },
    { id: 'reproduce', label: 'Reproduce locally' }
  ];
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  // Roving tab list: only the active tab is focusable. Focus enters the list
  // only after intentional interaction (click, Enter/Space, or arrow key) —
  // never on mount, so the first Tab reaches the skip link / hero.
  const moveTab = (event: React.KeyboardEvent, id: typeof tab, delta: number) => {
    event.preventDefault();
    const index = tabList.map(t => t.id).indexOf(id);
    const next = tabList[(index + delta + tabList.length) % tabList.length].id;
    setTab(next);
    const node = tabRefs.current[next];
    if (node) node.focus({ preventScroll: true });
  };

  const copyText = (key: string, text: string) => {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(prev => (prev === key ? null : prev)), 1800);
    }).catch(() => {});
  };

  return (
    <section className="section-block developer-explorer" id="developer-explorer" aria-labelledby="developer-explorer-heading">
      <header className="section-heading">
        <div>
          <div className="overline">05 / Anonymous developer exploration</div>
          <h2 id="developer-explorer-heading" tabIndex={-1}>Explore the platform.</h2>
        </div>
        <p>Inspect how After the Click discovers promises, evaluates release impact, enforces fail-closed exit codes, and scales beyond the live Workshop fixture. No account required; arbitrary repository execution stays local-only.</p>
      </header>

      <div className="explorer-shell">
        <div className="explorer-tabs" role="tablist" aria-label="Developer exploration views">
          {tabList.map(({ id, label }) => (
            <button
              key={id}
              ref={el => { tabRefs.current[id] = el; }}
              id={`atc-explorer-tab-${id}`}
              type="button"
              role="tab"
              aria-controls={`atc-explorer-panel-${id}`}
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                  const delta = event.key === 'ArrowRight' ? 1 : -1;
                  moveTab(event, id, delta);
                }
                if (event.key === 'Home') {
                  event.preventDefault();
                  setTab(tabList[0].id);
                  const node = tabRefs.current[tabList[0].id];
                  if (node) node.focus({ preventScroll: true });
                }
                if (event.key === 'End') {
                  event.preventDefault();
                  setTab(tabList[tabList.length - 1].id);
                  const node = tabRefs.current[tabList[tabList.length - 1].id];
                  if (node) node.focus({ preventScroll: true });
                }
              }}
              className={tab === id ? 'explorer-tab active' : 'explorer-tab'}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="explorer-body">
          {tabList.map(({ id }) => (
            <div
              key={id}
              role="tabpanel"
              id={`atc-explorer-panel-${id}`}
              aria-labelledby={`atc-explorer-tab-${id}`}
              tabIndex={-1}
              hidden={tab !== id}
            >
              {id === 'families' && (
                <div className="explorer-grid">
                  {families.map(f => (
                    <article key={f.id} className="explorer-card">
                      <div className="explorer-card-head">
                        <h3>{f.name}</h3>
                        <span className={'chip ' + f.tone}><span aria-hidden="true" className="chip-dot" />{f.mode}</span>
                      </div>
                      <p>{f.summary}</p>
                      <dl className="explorer-dl">
                        <div><dt>Promise</dt><dd>{f.promise}</dd></div>
                        <div><dt>Observed</dt><dd>{f.outcome}</dd></div>
                      </dl>
                      <div className="explorer-card-foot">
                        {f.id === 'workshop' ? (
                          <button type="button" className="secondary-button" onClick={onRunWorkshop}>Run live Workshop</button>
                        ) : f.jumpTo ? (
                          <a className="secondary-button" href={f.jumpTo}>Inspect recorded case</a>
                        ) : (
                          <span className="micro">Requires local authorized runner</span>
                        )}
                        <button type="button" className="text-button" onClick={() => copyText(f.id, f.command)}>
                          {copied === f.id ? 'Copied command' : 'Copy CLI'}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}

              {id === 'obligations' && (
            <div className="explorer-panel-split">
              <div>
                <h3>Static discovery proposes. Humans approve.</h3>
                <p>The AST analyzer traces imports, routes, worker queues, SQL mutations, and user-facing retry wording across files. Proposals are never verdicts until a developer reviews the exact obligation, collector binding, and commit SHA.</p>
                <ul className="explorer-list">
                  <li><strong>Read-only readback:</strong> Independent SQL queries decide durable counts; HTTP 200/202 alone never proves a write.</li>
                  <li><strong>Stale approval protection:</strong> Changing source bytes invalidates prior approvals (HTTP <code>409</code>).</li>
                  <li><strong>Conservative scope:</strong> Omitted checks are explicitly listed as not executed, never marked passed.</li>
                </ul>
              </div>
              <div className="explorer-code-box">
                <div className="explorer-code-head">
                  <span>Reviewed policy example (examples/ci/commerce-policy.json)</span>
                  <button type="button" className="text-button" onClick={() => copyText('policy', obligationSample)}>
                    {copied === 'policy' ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre><code>{obligationSample}</code></pre>
              </div>
            </div>
          )}

          {id === 'impact' && (
            <div className="explorer-panel-split">
              <div>
                <h3>Conservative release-impact analysis</h3>
                <p>Given immutable base and candidate Git SHAs, After the Click traces reverse import graphs, route changes, queue keys, retry identifiers, and runtime-loaded wording to decide which obligations require re-execution.</p>
                <ul className="explorer-list">
                  <li><strong>Unknown triggers full rerun:</strong> Dynamic imports, schema migrations, file-mode changes, or renamed source files fall back to full reviewed execution.</li>
                  <li><strong>Honest Build 64 benchmark:</strong> Across 9 immutable selection pairs, all 18/18 required actions were selected with <strong>0 relevant omissions</strong> and <strong>0 execution savings</strong> (conventional Playwright + SQL was faster at 726.43 ms vs 1,842.18 / 1,899.33 ms median wall).</li>
                </ul>
              </div>
              <div className="explorer-code-box">
                <div className="explorer-code-head">
                  <span>Bounded sealed evaluation (Build 64 historical baseline)</span>
                </div>
                <pre><code>{`100 / 100 expected outcomes (10 authored synthetic families)
 30 /  50 physical defect recall (60%)
 30 /  30 sufficient-evidence recall (100%)
  0 /  50 false reassurance
  0 /  50 false alarms
 30       abstentions (unresolved, never silent pass)

Interpretation: bounded measurements on authored fixtures.
Not universal real-world accuracy, speedup, or cost savings.`}</code></pre>
              </div>
            </div>
          )}

          {id === 'exits' && (
            <div className="explorer-exit-grid">
              {exitCodes.map(e => (
                <article key={e.code} className="explorer-exit-card">
                  <div className="explorer-exit-head">
                    <code>exit {e.code}</code>
                    <strong>{e.label}</strong>
                  </div>
                  <p>{e.detail}</p>
                </article>
              ))}
            </div>
          )}

          {id === 'reproduce' && (
            <div className="explorer-panel-split">
              <div className="explorer-code-box">
                <div className="explorer-code-head">
                  <span>Windows PowerShell (Node 24 x64 / ARM64)</span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => copyText('win', 'node scripts/atc-device.mjs diagnose\nnode scripts/atc-device.mjs setup\nnode scripts/atc-device.mjs test\nnode scripts/atc-device.mjs start')}
                  >
                    {copied === 'win' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre><code>{`node scripts/atc-device.mjs diagnose
node scripts/atc-device.mjs setup
node scripts/atc-device.mjs test
node scripts/atc-device.mjs start`}</code></pre>
                <p className="micro">Use <code>npm.cmd</code> if PowerShell execution policy blocks <code>npm.ps1</code>.</p>
              </div>
              <div className="explorer-code-box">
                <div className="explorer-code-head">
                  <span>External consumer quickstart (offline synthetic)</span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => copyText('cli', 'node scripts/atc.mjs quickstart ./new-atc-demo --approve-local-synthetic')}
                  >
                    {copied === 'cli' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre><code>{`node scripts/atc.mjs quickstart ./new-atc-demo --approve-local-synthetic`}</code></pre>
                <p className="micro">Creates an isolated synthetic repo, runs independent SQL readback, and exits <code>10</code> on the seeded duplicate.</p>
              </div>
            </div>
          )}
            </div>
          ))}
        </div>
        <span className="sr-only" role="status" aria-live="polite">{copied ? 'Copied to clipboard' : ''}</span>
      </div>
    </section>
  );
}
