<div align="center">
  <img src="public/mark.svg" width="76" alt="After the Click logo" />
  <h1>After the Click</h1>
  <p><strong>Know what happened before you tell a user to try again.</strong></p>
  <p>A developer platform for investigating retries, verifying durable outcomes, and catching changes in user-facing guidance across software releases.</p>

  <nav>
    <a href="#one-minute-judge-guide">One-minute judge guide</a> ·
    <a href="#quickstart">Run locally</a> ·
    <a href="#what-is-live-and-what-is-recorded">Scope</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#measured-evidence-bounded">Evidence</a>
  </nav>

  <br />

  <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/React-19-20232a?style=flat-square&logo=react" />
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-readback-003B57?style=flat-square&logo=sqlite" />
  <a href="https://github.com/PrathamKapoor/After-the-Click/releases/tag/v1.0.0"><img alt="Stable release" src="https://img.shields.io/badge/Release-v1.0.0-43b995?style=flat-square" /></a>

  <br /><br />

  <!-- ABOVE-THE-FOLD PROOF: one real cropped result, four working controls, primary demo CTA -->
  <h3 id="see-the-difference">See the difference in one result</h3>
  <p><em>Both releases report <code>Request processed</code> after a timeout and retry — but Candidate B queued <strong>2 confirmation jobs</strong> instead of 1, contradicting the reviewed rule “at most one confirmation job.” Unknown delivery is never treated as zero.</em></p>

  <p align="center">
    <a href="#see-the-difference"><img src="docs/media/rc3-workbench.webp" width="700" alt="Cropped Workshop result: one booking per version, 1 vs 2 queued confirmation jobs, contradicted rule" /></a>
  </p>

  <p><strong>Four working controls</strong> — no account, API key, payment, or installation required:</p>
  <ul style="text-align:left; display:inline-block; list-style-position:inside;">
    <li><strong>A → B</strong> — Regression: one booking per version, 1 vs 2 queued confirmation jobs</li>
    <li><strong>A → A</strong> — No alert in the tested scope (negative control stays clean)</li>
    <li><strong>Withhold readback</strong> — Unresolved: missing trusted readback stops a safe verdict</li>
    <li><strong>B → A</strong> — Possible fix in the tested cases</li>
  </ul>

  <p>
    <strong style="display:inline-block;margin-right:8px;">Live demo (Build 65.2):</strong>
    <a href="https://atc.prathkap.in/" style="text-decoration:underline;">▶ Run at atc.prathkap.in</a>
    &nbsp;&nbsp;
    <a href="#quickstart" style="text-decoration:underline;">Run locally →</a>
  </p>
  <p class="muted" style="font-size:0.9em;">The deployed Build 65.2 revision is read from <code>/api/version</code> and <code>/atc-build-manifest.json</code> at runtime — it is the immutable app SHA, not hardcoded here (docs tip tracks the review branch separately). All four pre-existing deployments remain intact below.</p>

  <nav style="margin-top:10px;">
    <a href="#the-problem">The problem</a> ·
    <a href="#product-tour">Product tour</a> ·
    <a href="#key-questions">Key questions</a> ·
    <a href="#real-application-validation">Validation</a> ·
    <a href="#measured-evidence-bounded">Evidence</a> ·
    <a href="#limitations">Limitations</a>
  </nav>
</div>

---

## Build 66.1 development release & hosted Build 65.2 status

> **Review branch:** [`review/openverse-build661`](https://github.com/PrathamKapoor/After-the-Click/tree/review/openverse-build661) (isolated from automatic Vercel previews via `vercel.json` `git.deploymentEnabled`)
> **Hosted public demo (Build 65.2, unchanged):** [`https://atc.prathkap.in/`](https://atc.prathkap.in/) — deployed from `ed2a9809c4454485eb6d0e6b871df1bb22b22123`. **Build 66.1 is a local development release and is NOT yet deployed to `atc.prathkap.in`.**
>
> All five pre-existing deployments remain intact and unchanged:
>
> - [`https://aftertheclick.vercel.app/`](https://aftertheclick.vercel.app/) — original stable public Workshop demo (**intact**).
> - [`https://aftertheclick-next.vercel.app/`](https://aftertheclick-next.vercel.app/) — separate earlier developer site (**intact**).
> - [`https://after-the-click-openverse-65.vercel.app/`](https://after-the-click-openverse-65.vercel.app/) — preserved Build 65 judge fallback (**intact**).
> - [`https://after-the-click-openverse-651.vercel.app/`](https://after-the-click-openverse-651.vercel.app/) — preserved Build 65.1 judge (**intact**).
> - [`https://after-the-click-openverse-652.vercel.app/`](https://after-the-click-openverse-652.vercel.app/) — preserved Build 65.2 judge, backing `https://atc.prathkap.in` (**intact**).

### What Build 66.1 adds (local development release)

- **Behavioral Git Diff & Evidence Completeness** — side-by-side comparison of reviewed user-facing promises against durable readback across revisions.
- **Real Verify Fix execution** — executes real disposable SQLite/runner checks and preserves durable evidence rather than simulated verdicts.
- **Interactive Investigation Timeline** — step through requests, retries, timeouts, and readback observations.
- **Allowlisted, redacted investigation reports** — removes inferred attempts and preserves incomplete evidence honestly.
- **Disposable sample app onboarding** — local onboarding without touching production data.
- **Verified baseline metrics (independent audit):** `445/445` evaluator expectations, `2/2` real repair verification tests, `755/755` archive checksums, 25 linear development commits with 35 changed files.

### Build 66.1 screenshots (real local captures)

| A → B Behavioral Diff (1440px) | Withhold Readback (390px) |
| --- | --- |
| ![Build 66.1 A to B comparison at 1440px](docs/screenshots/build661-ab-1440.png) | ![Build 66.1 withhold readback at 390px](docs/screenshots/build661-withhold-390.png) |

| Real Repair Verification (Case C) | Real Repair Verification (Case D1) |
| --- | --- |
| ![Build 66.1 real repair verification case C](docs/screenshots/build661-repair-C.png) | ![Build 66.1 real repair verification case D1](docs/screenshots/build661-repair-D1.png) |

> **Known limitations (honest status):** Build 66.1 is **not** claimed to be production-ready or deployed to hosted infrastructure. Hosted `https://atc.prathkap.in` remains on Build 65.2. Complete loaded concurrency qualification, some opt-in browser/stress scenarios, and live PostgreSQL acceptance in CI remain tracked for follow-up stabilization. See [release boundaries](docs/campaign-55-64/RELEASE-BOUNDARIES.md).

## Pitch

When a request times out and an app says **“try again,”** a visible success response cannot tell you whether the first click already wrote to the database. **After the Click** binds reviewed user-facing promises (such as *at most one booking*, *at most one pickup ticket*, or *at most one confirmation job*) to controlled retry schedules and independently read persisted records. It separates healthy outcomes, seeded duplicates, and missing evidence—keeping incomplete observations **unresolved** instead of guessing—and lets teams gate immutable Git revisions with verifiable JSON receipts and CLI exit codes (`0` supported, `10` contradicted, `11` unresolved).

## One-minute judge guide

No account, API key, payment, or installation is required for the stateless judge interface (use the standalone Build 65.2 live judge URL, or launch locally via [Quickstart](#quickstart)):

1. **Open the Workshop comparison (live).** Compare Reference **A** versus Candidate **B** after a timeout and retry. Both report `Request processed` and keep 1 booking; confirmation jobs go from `1` to `2` in fresh disposable SQLite ledgers.
2. **Withhold evidence (honest abstention).** Toggle trusted readback off and rerun. The HTTP responses still look fine, and the verdict becomes **unresolved**—unknown is not zero.
3. **Check the control and repair.** Compare **A vs A** (healthy control) and **B vs A** (possible fix in the tested scope).
4. **Inspect the ₹699 Cooked casebook (recorded).** Step through cases **A** (1 ticket, simulated ₹699), **B** (2 tickets, simulated ₹1,398), **C** (readback withheld → unknown), and **D** (isolated repair back to 1 ticket while keeping B's failure visible). **No real payment was made.**
5. **Read the boundaries.** Check the scope table below before comparing what runs live in the browser versus what requires an authorized local runner.

## What is live and what is recorded

| Surface | Mode | What actually executes | External / payment claims |
| --- | --- | --- | --- |
| **Workshop comparison** (judge web UI & `/api/compare`) | **Live** | Executes the bundled synthetic `RegistrationRun` fixture against fresh disposable SQLite ledgers per release/repetition, then removes temporary storage | No real registration; queued confirmation job ≠ email delivery |
| **Cooked casebook** (browser panel) | **Recorded** | Replays pinned local Build 08C / Build 58–64 casebook evidence (`e57aa2fe…6ed29`) with verifiable receipt digests | **₹699** and **₹1,398** are **simulated ledger entries**, not real charges; no live call to Cooked from a hosted function |
| **Cooked native kiosk / CLI** (`scripts/serve-local-cooked.mjs`) | **Local opt-in only** | Runs the authorized pinned `Cooked@9016008` source on loopback with isolated SQLite state and a separate simulated debit ledger | Requires local prepared source & explicit consent; never runs on hosted serverless functions; simulated ledger only |
| **Developer workspace & portable CLI** (`scripts/atc.mjs`) | **Local / opt-in** | Source discovery, reviewed obligations, durable investigation planning, revision impact analysis, and local runner execution | Hosted auth/Neon/container isolation remain separate gated steps |

## Key questions

- **Why not Playwright plus SQL?** A well-written Playwright test with scoped, independent SQL assertions is a strong baseline and can catch the same duplicate. On our paired Build 64 benchmark, conventional Playwright + scoped SQL was **faster** (see [Measured evidence](#measured-evidence-bounded)). After the Click's contribution is packaging reviewed user-facing promises, executable failure schedules, independent readback contracts, explicit abstention (`unresolved`), revision linkage, and receipt-verified release/repair gates—not claiming universal accuracy, speedup, or fewer executions.
- **What proves a write?** An independently executed, read-only, properly scoped query over durable state (bound to the investigated owner, operation, revision, and pre/post baseline). An HTTP `200`/`202` response proves a response was returned, not that a durable write occurred; a queued job record proves a job row exists, not that an email or webhook was delivered.
- **What happens without evidence?** The evaluator returns **unresolved** (exit `11` in the reviewed CLI gate). Incomplete collection, missing terminal readback, withdrawn evidence, or mismatched scope never silently becomes a pass or “zero rows.”
- **What is live?** Only the stateless **Workshop** comparison runs live in the anonymous judge UI (using fresh disposable SQLite ledgers). The browser **Cooked** panel is a **recorded** casebook. Running Cooked live or inspecting arbitrary repositories requires an explicitly authorized local runner on your machine.

---

## The problem

A student is trying to reserve the last seat in a workshop. They click **Register**, the request times out, and the page asks them to try again.

Did the first request fail? Or did the database save the booking and only the response get lost?

A retry could create a duplicate order, charge, booking, or notification. Software updates can change the outcome without changing the screen. The application might report success in both releases, even when their effects differ.

After the Click lets developers reproduce that interaction, inspect what was actually persisted, and check the precise behaviour they promised their users.

### The ₹699 retry story (simulated ledger)

In a controlled local run of the pinned Cooked campus ordering application, a successful retry followed a deliberately lost response. Independent scoped ticket reads distinguish the healthy path (1 ticket), a deliberately seeded duplicate (2 tickets), an evidence-withheld path (**unresolved**), and an isolated repair (1 ticket again while preserving the original failing record). The accompanying separate **synthetic charge ledger** recorded **₹699** and **₹1,398** for the first two cases. **No payment was made, no real orders were placed, and the browser panel replays a recording rather than executing Cooked inside a hosted function.** Inspect the actual receipt rather than trusting a screenshot.

## See the difference

In the controlled Workshop example, both releases report `Request processed` after a timeout and retry.

| Observed outcome | Reference A | Candidate B |
| --- | :---: | :---: |
| Visible response | Request processed | Request processed |
| Bookings saved | 1 | 1 |
| Confirmation jobs queued | 1 | **2** |
| Email delivery | Unknown | Unknown |

The booking is still correct. The extra queued job contradicts the reviewed rule **“at most one confirmation job.”** The interface alone would not expose the difference, and a queued job does not establish email delivery.

<p align="center">
  <img src="docs/media/rc3-workbench.webp" width="100%" alt="Actual workshop release comparison showing one extra confirmation job and the exact contradicted rule" />
</p>

The releases in this example are deliberately seeded synthetic variants. Remove trusted readback to see the result become unresolved.

---

## Product tour

### 1. Explore the investigation

The comparison shows the released behaviour, the candidate's behaviour, the reviewed rule, and the records behind the result.

<img src="docs/media/judge-chapter.webp" width="100%" alt="The After the Click product walkthrough with the evidence comparison" />

### 2. Connect an application

In the local developer workspace, import a repository or source snapshot, inspect discovered interactions, review behavioural rules, and confirm the relevant effects.

<img src="docs/campaign/evidence/screenshots/journey-05-workspace.png" width="100%" alt="Developer workspace browser capture" />

### 3. Run an investigation

Approve an execution binding for the exact revision. The engine plans a bounded experiment, queues a local runner job, collects scoped evidence, and evaluates the reviewed obligation.

<img src="docs/campaign/evidence/screenshots/journey-09-investigation.png" width="100%" alt="Investigation workflow browser capture" />

### 4. Use it on a smaller screen

<p align="center">
  <img src="docs/media/judge-mobile.webp" width="300" alt="Responsive public landing page" />
  &nbsp;
  <img src="docs/campaign/evidence/screenshots/journey-10-mobile.png" width="300" alt="Mobile workspace browser capture" />
</p>

<sub>Screenshots are actual local browser captures from their corresponding releases/candidates (Build 33 / RC3 / judge captures), not claims about current hosted authentication or Build 65 final visual polish.</sub>

### 5. Trace a release change to a reviewed promise

Analyze two immutable Git revisions (no target code execution). Source relationships are static or inferred; the report identifies affected, unknown, stale, and explicitly omitted obligations. An omitted obligation is not a passing test.

<img src="docs/media/release-impact-actual.png" width="100%" alt="Actual local release impact explorer with an affected reviewed checkout obligation" />

```sh
node scripts/atc.mjs doctor
node scripts/atc.mjs impact /path/to/repo BASE_SHA HEAD_SHA obligations.json report.json
```

[Impact input and evidence limits](docs/campaign-49-54/RELEASE_IMPACT.md)

## Core capabilities

| Capability | What it does |
| --- | --- |
| **Source intelligence** | Identifies routes, UI wording, handlers, and potential writes using AST/token analysis. Binds imports to revision identity. |
| **Guidance registry** | Keeps actual user-facing messages alongside reviewed rules, source locations, verification status, and staleness. |
| **Reviewed obligations** | Expresses retry behaviour as typed predicates (at-most-once, exactly-once, duplicate resources/jobs, durable-state consistency). |
| **Durable investigations** | Persists intent, scoped approval, leases, budgets, cancellation fences, and terminal states across bounded runs. |
| **Local runner** | Executes approved manifests with scoped credentials, environment allowlist, leases, timeouts, and cancellation. |
| **Evidence collection** | Associates HTTP observations and independently read persisted records with exact revision, operation, identity, and execution scope. |
| **Release comparisons** | Identifies newly contradicted promises, existing problems, possible fixes, and unresolved results with compatibility gating. |
| **Reports and CI** | Exports reviewable JSON/Markdown/HTML reports and machine-readable CLI release gates with SHA-256 receipts. |

---

## Architecture

```mermaid
flowchart LR
    A["Application source"] --> B["Source discovery"]
    B --> C["Reviewed obligation"]
    C --> D["Investigation engine"]
    D --> E["Approved local runner"]
    E --> F["Target application"]
    F --> G["Evidence collectors"]
    G --> H["Scoped evaluator"]
    C --> H
    H --> I["Verdict and findings"]
    I --> J["Registry / release comparison"]
    I --> K["JSON + Markdown report"]
```

A developer reviews a rule, approves how it may be tested, and selects the application revision. The deterministic investigation engine advances through authorized steps, gathers evidence through the collector contract, and checks the reviewed rule without relying on an LLM to decide correctness.

| Evidence for an at-most-once booking rule | Verdict |
| --- | --- |
| A complete, correctly scoped read finds one booking | Supported in the tested scenario |
| Two distinct attributed bookings are independently observed | Contradicted |
| The request returned success, but durable readback is missing | Unresolved |

A complete zero-record observation and an incomplete observation are not interchangeable. Evidence from another customer, operation, or execution cannot decide this rule. Withdrawn evidence supersedes dependent findings.

[Architecture and evidence boundaries](docs/ARCHITECTURE.md) · [Portable CLI](docs/PORTABLE-CLI.md) · [Release boundaries](docs/campaign-55-64/RELEASE-BOUNDARIES.md)

## Real application validation

### Cooked — campus food ordering

[Cooked](https://github.com/PrathamKapoor/Cooked) is a separate campus food ordering application. The platform investigated its pinned pickup route (`9016008fe72f8beda0ceb06d33056025e92b8fb4`) in an isolated local installation, reading its SQLite state independently.

| Controlled experiment | Attributed persisted tickets | Separate simulated ledger | Result |
| --- | :---: | :---: | --- |
| **A.** Unmodified app, lost response + retry under one device | **1** | **₹699** (simulated) | Supported |
| **B.** Deliberately modified copy with deduplication bypassed | **2** | **₹1,398** (simulated) | Contradicted |
| **C.** Final readback deliberately withheld | Unknown | Unknown | Unresolved |
| **D.** Isolated repair restoring authentic guard (+ control owner) | **1** | **₹699** (simulated) | Supported (B retained) |

An earlier experiment counted another customer's record in the global store. The corrected collector uses the investigated owner identity and a pre/post baseline; the original result is preserved and superseded in the [correction report](docs/campaign/COOKED_EVIDENCE_CORRECTION.md).

The hosted/browser Cooked panel is a **recorded** casebook. Running Cooked live requires the opt-in local kiosk described in [COOKED-JUDGE.md](docs/campaign-55-64/COOKED-JUDGE.md).

### Where else can this help?

- **Payments and refunds:** verify whether repeated requests create a second transaction record.
- **Appointments and travel:** determine whether a failed response consumed a reservation.
- **E-commerce:** check duplicate orders, receipts, notifications, and background jobs.
- **University systems:** verify registrations, submissions, and seat allocation after a retry.

These are potential integration domains, not claims of completed deployments in those industries.

---

## Measured evidence (bounded)

> **Historical Build 64 baseline (`079c69b4e0585fb6db7012360fd330079c25e027`, Linux x64)** — preserved historical baseline. **Build 65.2 (`ed2a9809c4454485eb6d0e6b871df1bb22b22123`, review/openverse-build652) — deployed and verified at https://after-the-click-openverse-652.vercel.app.**
> Do not extrapolate these controlled synthetic and local measurements into universal accuracy, speedup, or execution savings.

| Suite / evaluation | Historical Build 64 result | Scope / caveat |
| --- | --- | --- |
| Ordinary Node test suite | **418 passed, 0 failed, 8 skipped (426)** | Skipped tests include opt-ins requiring external prepared fixtures |
| Ordinary Playwright browser suite | **31 passed, 0 failed, 6 skipped (37)** | Chromium 143.0.7499.0; skipped tests are separate opt-ins |
| Disposable native PostgreSQL 17.12 | **15 / 15 passed** | Local PG migrations, crash/rollback/reconnect, scoping, cleanup |
| Portable failure controls (2 target boundaries × 7 schedules) | **42 / 42** | 14 supported, 14 contradicted, 14 unresolved |
| Sealed independent synthetic evaluation (10 authored families) | **100 / 100 expected outcomes** | 80 primary + 20 holdout; authored synthetic targets, not 10 external commercial apps |
| Fault recall & safety on sealed 100-case set | **30 / 50 physical faults (60%)**; **30 / 30 with sufficient evidence (100%)** | **0 / 50 false reassurance**, 0 / 50 false alarms, 30 abstentions, 70 / 100 coverage |
| Paired developer benchmark (54 trials, 18 valid pairs) | **Conventional faster** | Median wall: **726.43 ms** (conventional Playwright + SQL) vs **1,842.18 ms** (reviewed) vs **1,899.33 ms** (assisted); active window **159.87 / 449.83 / 421.62 ms**; shared cloud load, no human productivity claim |
| Conservative experiment selection (9 immutable pairs) | **18 / 18 actions selected (0 executions saved)** | Safe full default was selected in all 9 pairs; no savings claimed |

**Build 65.2 status:** deployed and verified at `review/openverse-build652` (`ed2a9809c4454485eb6d0e6b871df1bb22b22123`). Node suite: **455 passed, 0 failed, 12 skipped (467)** across 2 consecutive runs; Browser suite: **31 passed, 0 failed (37)**; Cooked receipt verification: exit 0; ci-release-gate expression tests: **13 passed, 0 failed**. Detailed methodology lives in [INDEPENDENT-EVALUATION.md](docs/build60/INDEPENDENT-EVALUATION.md) and [DEVELOPER-VALUE.md](docs/build60/DEVELOPER-VALUE.md).

---

## Technology stack

| Layer | Technology |
| --- | --- |
| Web interface | React 19, TypeScript, Vite |
| Local server and API | Node.js 24, TypeScript |
| Source intelligence | TypeScript compiler AST, token scanning for supported fallback languages |
| Evidence and workspace storage | Node SQLite, Kysely, PostgreSQL / Neon |
| Authentication | Better Auth, Google OAuth configuration (hosted verification pending) |
| Verification | Node test runner, Playwright, GitHub Actions |
| Hosting | Vercel (stateless judge functions separate from local/persistent runners) |

## Quickstart

Use Node.js **24.x**.

### Linux / macOS (Bash)

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm run build:judge
npm run dev:judge
```

Open the loopback URL printed by the server (normally `http://127.0.0.1:4174`). To also launch the loopback-only synthetic developer workspace session (never use as hosted auth):

```bash
ATC_LOCAL_DEMO=1 npm run dev:judge
```

### Windows PowerShell

Use `npm.cmd` if PowerShell execution policy blocks `npm.ps1`:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm.cmd run build:judge
npm.cmd run dev:judge
```

For the loopback-only synthetic developer workspace session in PowerShell:

```powershell
$env:ATC_LOCAL_DEMO = '1'
npm.cmd run dev:judge
```

### Managed local launcher & CLI quickstart

```bash
node scripts/atc-device.mjs diagnose
node scripts/atc-device.mjs start
node scripts/atc.mjs doctor
node scripts/atc.mjs quickstart ./new-atc-demo --approve-local-synthetic
```

On Windows PowerShell, `node` runs without changing execution policy. See [DEVICE-AND-CLI.md](docs/campaign-55-64/DEVICE-AND-CLI.md) for offline setup, packed CLI consumption, and reset/stop commands.

### Verify from source

```bash
npm run typecheck
npm run lint
npm run build
npm test
npx --no-install playwright install chromium
npm run browser
```

On Windows PowerShell, replace `npm` with `npm.cmd` and `npx` with `npx.cmd` if needed. See [docs/VERIFICATION.md](docs/VERIFICATION.md) for opt-in suites and live Cooked setup.

## Limitations

- **No container sandbox yet:** in environments without Docker/Podman, the container check exits `2` (blocked) and does **not** silently downgrade to a trusted host process. The local runner uses environment allowlists, leases, timeouts, and explicit consent—not OS-level hostile-code isolation.
- **No hosted arbitrary-repo execution:** the public judge endpoint only runs the bundled synthetic Workshop fixture and displays recorded Cooked evidence.
- **Native Windows & ARM64 qualification pending:** Linux x64 ran the Build 64 qualification suite; portable PowerShell/Node scripts are prepared, pending full native Windows verification.
- **Hosted OAuth / Neon / Actions / Vercel gates:** remain separate owner-verified gates; both original sites (`aftertheclick.vercel.app`, `aftertheclick-next.vercel.app`) are untouched.
- **Simulated financial amounts:** ₹699 and ₹1,398 are simulated ledger rows driven by test ticket counts, never real payments.
- **Benchmark scope:** historical Build 64 numbers come from controlled synthetic/local fixtures; conventional Playwright + SQL was faster on the paired tasks, and the 9 selection pairs saved 0 executions.

See [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) for the complete list.

## Documentation

| Resource | Description |
| --- | --- |
| [START-HERE.md](START-HERE.md) | First-step setup, safety, and transfer checklist |
| [Judge guide](docs/campaign-55-64/JUDGE-GUIDE.md) | Step-by-step evaluation, tough Q&A, competition status |
| [Device and CLI](docs/campaign-55-64/DEVICE-AND-CLI.md) | Windows/Linux launcher, packed CLI, and exit codes |
| [Release boundaries](docs/campaign-55-64/RELEASE-BOUNDARIES.md) | Preview, runner, storage, and security boundaries |
| [Cooked local kiosk](docs/campaign-55-64/COOKED-JUDGE.md) | Opt-in local Cooked live execution & casebook receipts |
| [Feature matrix](FEATURE_MATRIX.md) | Capabilities, historical baselines, and open gates |
| [Known limitations](KNOWN_LIMITATIONS.md) | Security, evidence, benchmark, and deployment limits |
| [Architecture](docs/ARCHITECTURE.md) | Runtime boundaries, demo, and evidence model |
| [Verification guide](docs/VERIFICATION.md) | Reproduction and verification commands |
| [Portable CLI](docs/PORTABLE-CLI.md) | Reviewed inputs, comparisons, and receipts |
| [Independent evaluation](docs/build60/INDEPENDENT-EVALUATION.md) | Build 60/64 sealed 100-case methodology and caveats |
| [Developer value](docs/build60/DEVELOPER-VALUE.md) | Build 61/64 paired benchmark & selection methodology |
| [Publication manual](docs/campaign-55-64/PUBLICATION-MANUAL.md) | Owner-only manual release, smoke, and rollback steps |
| [Deployment handoff](DEPLOYMENT_HANDOFF.md) | Historical `aftertheclick-next` (`dc25bd9`) handoff reference |
| [Third-party notices](docs/NOTICES.md) | Asset and dependency attribution |

---

<div align="center">
  <img src="public/mark.svg" width="40" alt="After the Click mark" />
  <br />
  <strong>After the Click</strong>
  <br />
  Built by <a href="https://github.com/PrathamKapoor">Pratham Kapoor</a>
  <br />
  <a href="https://aftertheclick.vercel.app/">Original Workshop demo (unchanged)</a> ·
  <a href="https://github.com/PrathamKapoor/After-the-Click/issues">Report an issue</a>
</div>
