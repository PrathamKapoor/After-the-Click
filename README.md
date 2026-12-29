<div align="center">
  <img src="public/mark.svg" width="72" alt="After the Click mark" />
  <h1>After the Click</h1>
  <p><strong>Same success. Different consequences.</strong></p>
  <p>Verify what a retry actually did. Compare two releases against the promises made to users, using independently observed durable records.</p>

  [Open the public judge demo](https://aftertheclick.vercel.app/) · [Run locally](#run-locally) · [Evidence](#what-the-evidence-supports) · [Architecture](docs/ARCHITECTURE.md) · [Verification](docs/VERIFICATION.md)
</div>

![Branch-local judge preview: animated orbital landing, captured with reduced motion at desktop size](docs/media/judge-hero.webp)

<sub>Local capture of the judge workbench. Check the public version at <a href="https://aftertheclick.vercel.app/api/version">/api/version</a>.</sub>

## The screen is not the state

Both Workshop releases can report `Request processed` after a timeout and retry. Both retain one booking. The reference creates one confirmation job; the deliberately defective candidate can create two. The discrepancy refutes the reviewed promise of **at most one confirmation job**, without implying that either job delivered email.

![Evidence chapter in the new judge preview](docs/media/judge-chapter.webp)

![Actual A→B comparison in the local judge workbench, with one extra confirmation job](docs/media/rc3-workbench.webp)

<details><summary>Mobile preview and original local engineer workspace</summary>

<img src="docs/media/judge-mobile.webp" width="320" alt="Responsive judge landing page" />

![Original local engineer workbench showing the interactive Workshop demo and a recorded Cooked example](docs/media/workshop-demo.png)

</details>

After the Click combines a reviewed user-facing promise, controlled release replay, independent persisted-state readback, clause-level findings and an explicit unresolved state. It complements test and observability tooling; [Playwright](https://playwright.dev/docs/api-testing) can already assert backend state, [Pact](https://docs.pact.io/) can test contracts, and [OpenTelemetry](https://opentelemetry.io/docs/concepts/signals/traces/) records spans and relationships. The contribution here is the scoped investigation workflow and visible evidence boundary, not a claim that existing tools cannot test durable effects.

## One comparison, three honest answers

| Experiment | Observable outcome | Interpretation |
| --- | --- | --- |
| Same reference and candidate release | One booking and one job on each side in the tested case | No alert, bounded by the tested scope |
| A→B after a saved response is lost | One booking on each side; one vs two queued jobs | Regression against the reviewed job-count clause |
| Withhold trusted terminal evidence | HTTP response and retries remain observable | Unresolved comparison; insufficient evidence to decide |

The A, B and C releases are synthetic seeded Workshop variants. This is a controlled execution, not a discovered production incident or a claim of universal correctness. Use the failure schedule control to explore different fault boundaries. The source, configuration, executed choices and observation state matter; a comparison cannot be relabelled after its input changes.

## Choose the right workspace

| Workspace | Live synthetic execution | Persistence | External Cooked |
| --- | --- | --- | --- |
| [Public judge demo](https://aftertheclick.vercel.app/) | Workshop comparisons over an isolated, disposable ledger | No persistent operator workspace | Clearly labelled recording only |
| Branch-local judge preview | Reproducible stateless wrapper and product UI | No persistent operator workspace | Clearly labelled recording only |
| Full local engineer workspace | Workshop and equipment scenarios, review history, source and investigation workflows | Local SQLite, subject to evidence integrity and retention | Optional authorised pinned installation with fresh experiments |

The public alias may point to an earlier deployed candidate. Verify the exact deployment's version and source identity instead of assuming that a branch update changes production. The branch-local judge wrapper is kept distinct from the full operator application's storage and account namespace.

## Beyond the fixture

The recorded **Cooked pickup** case comes from an isolated installation at exact source revision `9016008fe72f8beda0ceb06d33056025e92b8fb4`. The authentic route returned HTTP 503 before persistence; the independent read-only inspection found no ticket or receipt. Retrying the identical request produced one ticket, one receipt and one held credit. A separate deliberately seeded lost-success scenario produced two tickets in the mutated version. It is **recorded** in the hosted judge view and can be **reproduced locally** only with the authorised pinned checkout and dependencies. No live production payments or notifications are claimed.

[Cooked setup, provenance and evidence](docs/COOKED.md)

The recorded library example uses a separate loopback reservation route and a read-only SQLite query. On the judge page, choose a schedule or scope, set the pickup notice maximum, then run the recorded investigation with a read budget. This is an internal transfer fixture. [Library capture and reproducible study](docs/BUILD-10-STUDY.md)

Use the [local CLI and receipt guide](docs/PORTABLE-CLI.md) to validate a reviewed input, compare evidence in CI, and verify an offline receipt against a separately trusted digest or signature. [Release checks and rollback](docs/JUDGE-DEPLOYMENT.md)

## Run locally

Use Node **24.21.0** and npm **11.19.0**. Install root dependencies from a fresh checkout, then build and launch either workspace.

### Full local engineer workspace

PowerShell:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
$env:PORT = '4275'
$env:DEMO_DIR = Join-Path $PWD '.local/publication-check'
npm.cmd start
```

Bash:

```bash
npm ci --ignore-scripts --no-audit --no-fund
PORT=4275 DEMO_DIR="$PWD/.local/publication-check" npm start
```

Open <http://127.0.0.1:4275/>. The app initializes an empty data directory. Stop the server and choose another empty directory for a fresh ledger. Retain the whole existing data directory for a restart test. Never expose the synthetic local account selection as production authentication.

### Stateless judge preview

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web run build
node scripts/serve-judge.mjs
```

Open the loopback address printed by the server. This preview runs the same stateless wrapper contract as the branch's deployment configuration; the Workshop executes server-side. It does not require a Cooked installation or real customer data. Deployment is separate; never replace a verified public alias without checking the build and production smoke tests.

## Verify

From the repository root:

```bash
npm run typecheck
npm run lint
npm run build
node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs
npx --no-install playwright install chromium
node scripts/verify-browser.mjs --timeout=120000 --workers=1 --trace=off --reporter=line
```

See [verification scope](docs/VERIFICATION.md) for browser, local judge, sealed/retained evidence, live Cooked opt-ins and release provenance. The deliberately seeded cases are not representative samples of arbitrary production failures. Report exact test counts, revision, environment and skipped checks; keep historical audit metrics separate from the current revision's reruns.

## What the evidence supports

An HTTP success establishes a response, not a durable effect. A reviewed obligation binds the claim to trace/readback records, scope and release. A finding applies only to its tested scenario and observed evidence. Incomplete collection or unavailable authorised readback is unresolved. The local store must distinguish a historical result from one whose raw evidence is still verifiable. The stateless public wrapper reports execution-time evidence and does not imply that a durable server-side archive remains available.

Version **1.0.0-rc.2** · [Third-party asset notices](docs/NOTICES.md) · [Design references](docs/design-reference.md)
