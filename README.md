<div align="center">
  <img src="public/mark.svg" width="76" alt="After the Click logo" />
  <h1>After the Click</h1>
  <p><strong>Know what happened before you tell a user to try again.</strong></p>
  <p>Verify whether applications actually do what they tell their users, and catch releases that break those promises.</p>

  <a href="https://aftertheclick.vercel.app/"><strong>Try the existing hosted Workshop</strong></a> ·
  <a href="#quickstart"><strong>Run this candidate locally</strong></a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#architecture">Architecture</a>

  <br />

  <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/React-19-20232a?style=flat-square&logo=react" />
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-readback-003B57?style=flat-square&logo=sqlite" />
  <a href="https://github.com/PrathamKapoor/After-the-Click/releases/tag/v1.0.0"><img alt="Stable release" src="https://img.shields.io/badge/Release-v1.0.0-43b995?style=flat-square" /></a>

  <br /><br />

  <a href="https://aftertheclick.vercel.app/"><img src="docs/media/judge-hero.webp" width="100%" alt="After the Click landing page with the live comparison entry" /></a>

  <p><a href="#the-problem">The problem</a> · <a href="#product-tour">Product tour</a> · <a href="#core-capabilities">Capabilities</a> · <a href="#real-application-validation">Validation</a> · <a href="#technology-stack">Stack</a></p>
</div>

---

## The problem

> **OpenVerse development candidate (Builds 55–64).** This checkout is an independently testable local candidate, not the revision currently served by either existing hosted site. Start with [the judge guide](docs/campaign-55-64/JUDGE-GUIDE.md), [developer and deployment boundaries](docs/campaign-55-64/RELEASE-BOUNDARIES.md), and the final transfer's revision-bound qualification ledger. Historical screenshots and links below are labeled; do not submit an older hosted revision as though it were this candidate.

### The ₹699 retry story

In a controlled local run of the pinned Cooked campus ordering application, a successful retry followed a deliberately lost response. Independent scoped ticket reads distinguish the healthy path (one ticket), a deliberately seeded duplicate (two), an evidence-withheld path (unresolved), and an isolated correction (one again). The accompanying separate **synthetic charge ledger** recorded ₹699 and ₹1,398 for the first two cases. No payment was made, no real orders were placed, and the recorded browser panel does not execute Cooked in a hosted function. Inspect the actual receipt rather than trusting a screenshot.


> **Release intelligence candidate (Builds 49–54):** local development introduces immutable revision impact analysis, conservative experiment selection, receipt revalidation, a portable CLI and actual disposable PostgreSQL testing. Neither hosted deployment has been modified. See [developer guide](docs/campaign-49-54/DEVELOPER-GUIDE.md) and [technical boundaries](docs/campaign-49-54/RUNTIME-ACCEPTANCE.md).

> **Builds 41–48 local review candidate:** see [integrated independent acceptance](docs/campaign-41-48/ACCEPTANCE.md). New review branch is not deployed; previous evidence is historical.

> **Development candidate (Builds 34–40):** see [independent acceptance, CI integration and reproduction](docs/campaign/BUILD34-40-ACCEPTANCE.md). The new campaign branch is locally verified, not deployed. The public Workshop demo remains the stable release; the developer preview is a separate surface.

A student is trying to reserve the last seat in a workshop. They click **Register**, the request times out, and the page asks them to try again.

Did the first request fail? Or did the database save the booking and only the response get lost?

A retry could create a duplicate order, charge, booking or notification. Software updates can change the outcome without changing the screen. The application might report success in both releases, even when their effects differ.

After the Click lets developers reproduce that interaction, inspect what was actually persisted, and check the precise behaviour they promised their users.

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

[Run the live comparison](https://aftertheclick.vercel.app/) · [See the stable release](https://github.com/PrathamKapoor/After-the-Click/tree/alt)

The releases in this example are deliberately seeded synthetic variants. The live public demonstration executes isolated Workshop comparisons on fresh disposable storage. Remove trusted readback to see the result become unresolved.

---

## Product tour

### 1. Explore the investigation

The comparison shows the released behaviour, the candidate's behaviour, the reviewed rule, and the records behind the result.

<img src="docs/media/judge-chapter.webp" width="100%" alt="The After the Click product walkthrough with the evidence comparison" />

### 2. Connect an application

On the feature-frozen developer candidate, import a public GitHub repository or source snapshot, inspect discovered interactions, review behavioural rules and confirm the relevant effects.

<img src="https://raw.githubusercontent.com/PrathamKapoor/After-the-Click/8f2206da0ef3ab20f380b5b4b66d09a261a33081/docs/campaign/evidence/screenshots/journey-05-workspace.png" width="100%" alt="Build 33 developer workspace browser capture" />

### 3. Run an investigation

Approve an execution binding for the exact revision. The engine plans a bounded experiment, queues a local runner job, collects scoped evidence and evaluates the reviewed obligation.

<img src="https://raw.githubusercontent.com/PrathamKapoor/After-the-Click/8f2206da0ef3ab20f380b5b4b66d09a261a33081/docs/campaign/evidence/screenshots/journey-09-investigation.png" width="100%" alt="Build 33 investigation workflow browser capture" />

### 4. Use it on a smaller screen

<p align="center">
  <img src="docs/media/judge-mobile.webp" width="300" alt="Responsive public landing page" />
  &nbsp;
  <img src="https://raw.githubusercontent.com/PrathamKapoor/After-the-Click/8f2206da0ef3ab20f380b5b4b66d09a261a33081/docs/campaign/evidence/screenshots/journey-10-mobile.png" width="300" alt="Build 33 mobile workspace browser capture" />
</p>

Screenshots are actual local browser captures from the corresponding release and candidate, rather than mockups or claims about current hosted authentication.

### 5. Trace a release change to a reviewed promise

Analyze two immutable Git revisions (no target code execution). Source relationships are static or inferred; the report identifies affected, unknown, stale and explicitly omitted obligations. An omitted obligation is not a passing test. The local product can import a genuine impact report, or a configured local operator can analyze a dedicated repository.

<img src="docs/media/release-impact-actual.png" width="100%" alt="Actual local release impact explorer with an affected reviewed checkout obligation" />

```sh
node scripts/atc.mjs doctor
node scripts/atc.mjs impact /path/to/repo BASE_SHA HEAD_SHA obligations.json report.json
```

[Impact input and evidence limits](docs/campaign-49-54/RELEASE_IMPACT.md)

## Core capabilities

| Capability | What it does |
| --- | --- |
| **Source intelligence** | Identifies routes, UI wording, handlers and potential writes using source analysis. Binds imports to revision identity. |
| **Guidance registry** | Keeps actual user-facing messages alongside reviewed rules, source locations, verification status and staleness. |
| **Reviewed obligations** | Expresses retry behaviour as typed predicates, including at-most-once, exactly-once, duplicate resources and jobs, and durable-state consistency. |
| **Autonomous investigations** | Plans authorised experiments, queues execution, tracks progress and stops when evidence is sufficient, unavailable or the budget is exhausted. |
| **Local runner** | Executes approved manifests with scoped credentials, leases, timeouts and cancellation. |
| **Evidence collection** | Associates HTTP observations and independently read persisted records with the exact revision, operation, identity and execution scope. |
| **Release comparisons** | Identifies newly contradicted promises, existing problems, possible fixes and unresolved results. Incompatible comparisons are flagged explicitly. |
| **Reports and CI** | Exports reviewable JSON and Markdown reports. The portable verification CLI supports machine-readable release checks and receipts. |

The historical [Build 33 candidate](https://github.com/PrathamKapoor/After-the-Click/tree/product/next) is an older public branch. The current private development checkout extends it. The anonymous hosted Workshop is intentionally smaller; local and hosted revisions must be verified independently.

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

A developer reviews a rule, approves how it may be tested and selects the application revision. The deterministic investigation engine advances through authorised steps. It gathers evidence through the collector contract and checks the reviewed rule without relying on an LLM to decide correctness.

| Evidence for an at-most-once booking rule | Verdict |
| --- | --- |
| A complete, correctly scoped read finds one booking | Supported in the tested scenario |
| Two distinct attributed bookings are independently observed | Contradicted |
| The request returned success, but durable readback is missing | Unresolved |

A complete zero-record observation and an incomplete observation are not interchangeable. Evidence from another customer, operation or execution cannot decide this rule. Withdrawn evidence supersedes dependent findings.

[Architecture and evidence boundaries](docs/ARCHITECTURE.md) · [Portable CLI](docs/PORTABLE-CLI.md)

## Real application validation

### Cooked — campus food ordering

[Cooked](https://github.com/PrathamKapoor/Cooked) is a separate Swiggy-style food ordering application developed for campus dining. The extended candidate was used to investigate its actual pickup route in an isolated installation, reading its SQLite state independently.

| Controlled experiment | Attributed persisted orders | Result |
| --- | :---: | --- |
| Unmodified application, initial request and retry under one device identity | **1** | Supported; both responses returned the same ticket |
| Deliberately modified copy with deduplication bypassed | **2** | Contradicted |
| Unrelated pre-existing orders | Excluded | Contamination does not create a false duplicate |

An earlier experiment counted another customer's record in the global store. The corrected collector uses the investigated owner identity and a pre/post baseline. The original result is preserved and explicitly superseded in the [correction report](https://github.com/PrathamKapoor/After-the-Click/blob/product/next/docs/campaign/COOKED_EVIDENCE_CORRECTION.md).

The public Cooked panel is a **recorded** demonstration, not a live call to another service. The latest generic product workflow has not repeated every fault-injection schedule; see the [acceptance report](https://github.com/PrathamKapoor/After-the-Click/blob/product/next/FINAL_ACCEPTANCE.md) for scope.

### Where else can this help?

- **Payments and refunds:** verify whether repeated requests create a second transaction record.
- **Appointments and travel:** determine whether a failed response consumed a reservation.
- **E-commerce:** check duplicate orders, receipts, notifications and background jobs.
- **University systems:** verify registrations, submissions and seat allocation after a retry.

These are potential integration domains, not claims of completed deployments in those industries.

---

## Technology stack

| Layer | Technology |
| --- | --- |
| Web interface | React 19, TypeScript, Vite |
| Local server and API | Node.js 24, TypeScript |
| Source intelligence | TypeScript compiler AST, token scanning for supported fallback languages |
| Evidence and workspace storage | Node SQLite, Kysely, PostgreSQL / Neon |
| Authentication | Better Auth, Google OAuth configuration |
| Verification | Node test runner, Playwright, GitHub Actions |
| Hosting | Vercel; separate public demonstration and extended platform |

## Quickstart

Use Node.js **24.x**. The reference verification environment used Node 24.21.0.

### Run the public demo locally

```bash
git clone --branch alt https://github.com/PrathamKapoor/After-the-Click.git
cd After-the-Click
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm run build:judge
npm run dev:judge
```

Open the loopback URL printed by the server (normally `http://127.0.0.1:4174`). Compare releases, inspect the records and withdraw trusted evidence.

### Run the extended investigation workflow

Start from the [feature-frozen developer branch](https://github.com/PrathamKapoor/After-the-Click/tree/product/next):

```bash
git clone --branch product/next https://github.com/PrathamKapoor/After-the-Click.git atc-next
cd atc-next
npm ci --ignore-scripts --no-audit --no-fund
node scripts/demo-investigation.mjs
```

The driver creates an isolated local workspace and executes a real controlled retry probe through an approved binding and local runner. No hosted OAuth credentials are necessary for this driver.

For the browser workspace:

```bash
npm --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm run build:judge
ATC_LOCAL_DEMO=1 npm run dev:judge
```

On Windows PowerShell, set `$env:ATC_LOCAL_DEMO = '1'` before starting the preview. This is a loopback-only development session using an isolated in-memory database. It must never be exposed as hosted authentication.

For the original local engineer workbench, see [the local server architecture](docs/ARCHITECTURE.md) and run `npm start` with a dedicated `DEMO_DIR`.

## Verify from source

From the checked-out branch:

```bash
npm run typecheck
npm run lint
npm run build
npm test
npx --no-install playwright install chromium
npm run browser
```

See the [verification guide](docs/VERIFICATION.md) for opt-in tests and live Cooked setup. The [final acceptance report](https://github.com/PrathamKapoor/After-the-Click/blob/product/next/FINAL_ACCEPTANCE.md) records the candidate's test scope and historical results.

## Project status

| Area | Current state |
| --- | --- |
| Public interactive workshop demo | [Available](https://aftertheclick.vercel.app/) |
| Stable release | [v1.0.0](https://github.com/PrathamKapoor/After-the-Click/releases/tag/v1.0.0) |
| Extended developer platform | [Build 33 feature-frozen candidate](https://github.com/PrathamKapoor/After-the-Click/tree/product/next) |
| Hosted developer workspace and sign-in | [Separate extended site](https://aftertheclick-next.vercel.app/); deployment revision, OAuth and live Neon acceptance remain separate gates |
| External application support | Cooked retry experiment verified in isolation; additional fault schedules and independent integrations remain open |
| Runner isolation | Local consent, environment allowlist and process limits; full container isolation remains future work |

After the Click complements existing testing, tracing and contract tools. Its focus is linking a reviewed user-facing rule to scoped execution evidence, showing a precise contradiction when one exists and keeping incomplete evidence unresolved. It does not establish universal software correctness or replace complete backend assertions.

## Documentation

| Resource | Description |
| --- | --- |
| [Architecture](docs/ARCHITECTURE.md) | Runtime boundaries, demo and evidence model |
| [Verification guide](docs/VERIFICATION.md) | Reproduction and verification commands |
| [Cooked setup](docs/COOKED.md) | Historical isolated integration and recording provenance |
| [Portable CLI](docs/PORTABLE-CLI.md) | Reviewed inputs, comparisons and receipts |
| [Feature inventory](https://github.com/PrathamKapoor/After-the-Click/blob/product/next/FEATURE_MATRIX.md) | Current candidate capabilities and open work |
| [Final acceptance](https://github.com/PrathamKapoor/After-the-Click/blob/product/next/FINAL_ACCEPTANCE.md) | Build 33 engineering acceptance and exact tested revision |
| [Known limitations](https://github.com/PrathamKapoor/After-the-Click/blob/product/next/KNOWN_LIMITATIONS.md) | Security, evidence and deployment boundaries |
| [Deployment handoff](https://github.com/PrathamKapoor/After-the-Click/blob/product/next/DEPLOYMENT_HANDOFF.md) | Extended workspace deployment prerequisites |
| [Third-party notices](docs/NOTICES.md) | Asset and dependency attribution |

---

<div align="center">
  <img src="public/mark.svg" width="40" alt="After the Click mark" />
  <br />
  <strong>After the Click</strong>
  <br />
  Built by <a href="https://github.com/PrathamKapoor">Pratham Kapoor</a>
  <br />
  <a href="https://aftertheclick.vercel.app/">Try the demo</a> ·
  <a href="https://github.com/PrathamKapoor/After-the-Click/issues">Report an issue</a>
</div>
