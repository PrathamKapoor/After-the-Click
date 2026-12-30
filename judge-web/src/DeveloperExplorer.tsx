import { useState } from 'react';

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
    summary: 'Cross-file AST onboarding discovering routes, workers, SQL writes, and user promises.',
    promise: 'Nine semantic proposal fields (still require human review before execution).',
    outcome: 'Stale source approval returns HTTP 409; historical findings stay intact.',
    command: 'node scripts/atc.mjs discover fixtures/equipment-desk-55 package.json server.mjs desk.mjs'
  },
  {
    id: 'async',
    name: 'Async documents & StudyPilot',
    mode: 'LOCAL CLI',
    tone: 'muted',
    summary: 'Out-of-order worker events and portable failure schedules across healthy, fault, and withheld cases.',
    promise: 'At most one durable effect regardless of retry or delayed delivery order.',
    outcome: 'Historical Build 64 baseline: 42/42 portable controls (14 supported, 14 contradicted, 14 unresolved).',
    command: 'node scripts/verify-portable-failures.mjs'
  }
];

const exitCodes = [
  { code: '0', label: 'Supported in tested scope', detail: 'Every required reviewed obligation passed with complete authoritative readback.' },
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
  "gate": { "contradicted": "fail", "unresolved": "fail" },
  "reviewed": {
    "requiredCases": [{ "scenario": "retry", "repetition": 1 }],
    "obligations": [{
      "id": "one-purchase",
      "semanticVersion": "1.0.0",
      "effect": "purchase",
      "predicate": { "kind": "lte", "value": 1 }
    }]
  }
}`;

export default function DeveloperExplorer({ onRunWorkshop }: { onRunWorkshop: () => void }) {
  const [tab, setTab] = useState<'families' | 'obligations' | 'impact' | 'exits' | 'reproduce'>('families');
  const [copied, setCopied] = useState<string | null>(null);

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
          {[
            ['families', 'Application families'],
            ['obligations', 'Obligations & AST'],
            ['impact', 'Release impact'],
            ['exits', 'Exit codes & trust'],
            ['reproduce', 'Reproduce locally']
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'explorer-tab active' : 'explorer-tab'}
              onClick={() => setTab(id as typeof tab)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="explorer-body" role="tabpanel">
          {tab === 'families' && (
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

          {tab === 'obligations' && (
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

          {tab === 'impact' && (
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

          {tab === 'exits' && (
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

          {tab === 'reproduce' && (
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
        <span className="sr-only" role="status" aria-live="polite">{copied ? 'Copied to clipboard' : ''}</span>
      </div>
    </section>
  );
}
