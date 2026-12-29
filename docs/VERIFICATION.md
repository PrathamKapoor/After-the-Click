# Verification and release evidence

A result without an exact tested source revision, executed parameters and evidence scope is not a release certification. Keep historical results, current branch results and deployed alias verification in separate records. Never convert a skipped or fixture-only test into a real integration claim.

## Release gates

| Gate | Observable acceptance |
| --- | --- |
| Clean checkout | Pinned Node/npm, lockfile installation, typecheck, lint and build; run on Windows and Linux |
| Evidence integrity | Managed raw-ledger mutation/deletion leaves historical findings visible only as historical; current export/approval fails closed when evidence is unverifiable |
| Coverage | Repeated coordinates and run IDs cannot inflate coverage; absent/malformed evidence remains unresolved; valid contradictory evidence can still refute |
| Local runtime | Synthetic Workshop/equipment schedules, terminal-count oracle, ownership, review, restart, expiry, cancelled collection and source scope |
| Browser | Bundled Chromium workflows; actual interactions, keyboard, focus restoration, mobile, reduced motion, result state and responsive evidence table |
| Stateless judge | Serve the built frontend from the stateless wrapper, run real A→B, A→A, withhold evidence, delayed/writelost/stop schedules and malformed input; verify actual response/evidence scope |
| Stale state | Edit candidate/reference, schedule or evidence mode after submit; old result cannot masquerade as current. Abort/ignore superseded responses |
| Live Cooked opt-in | Pinned, authorised isolated checkout; native prewrite 503, intentionally seeded lost success, cancellation, fresh/retained evidence. Do not run against production |
| Public deployment | Verify alias, exact version/source, CSS/assets and real default/same-build/withheld results at desktop/mobile after whatever revision actually deployed |

## Commands

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run lint
npm run build
node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs
npx --no-install playwright install chromium
node scripts/verify-browser.mjs --timeout=120000 --workers=1 --trace=off --reporter=line
```

For the bundled stateless judge frontend and wrapper:

```bash
npm --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web run build
node scripts/verify-judge-preview.mjs
node scripts/verify-landing-polish.mjs
```

The independent preview script starts the local built wrapper, verifies actual API outcomes and browser interaction, then terminates it. It intentionally rejects non-loopback targets; do not load-test a public/shared free deployment.

Run long verification suites against a frozen source tree. The persistent engineer refuses new current comparisons if bundled source or runtime dependencies change after server startup. Restart the loopback engineer server after a change and run a fresh comparison. Existing sealed history is preserved.

The public fixtures are synthetic. The quiet Chromium runner starts disposable server/storage workspaces. Tests requiring separately prepared Cooked or deliberately retained readback have explicit opt-in requirements. Follow [COOKED.md](COOKED.md) for an authorised pinned installation; set `npm_config_bin_links=false` where Linux symlink handling requires it. Keep fresh and retained fixture outputs separate and identify reused run IDs explicitly. Use separate output paths for separate scenarios; preserve evidence-loss preconditions instead of modifying expectations to hide a failure.

## Capture a truthful release ledger

Record version, Git commit, dependency lock and Node/npm/OS/browser versions; command, exit status, passed/failed/skipped counts; build output and screenshot paths; exact API parameters and expected/observed result; a specific reason for each skipped opt-in. Browser screenshots must represent the live code being assessed and identify the actual viewport/emulation. Do not include private credentials, hidden metadata, raw customer records or user-specific state. Reference screenshots are visual design inputs, not product execution evidence.

The separately sealed frozen evaluators and raw earlier experimental inputs remain preserved with historical checksums. Their archives and private results are outside this public repository. Current runtime source and deliberate synthetic fixtures used by the public tests are included. For a release or hackathon package, link the actual accepted run or reproducible logs rather than reporting historical counts as though they were rerun after the latest change.


## Independent review-branch validation — 28 December 2026

The following are bounded, independently executed cloud Linux checks, not production certification. Core changes were tested before the final landing-only visual refinement; the rebuilt judge frontend was then retested separately.

| Test | Observed |
| --- | --- |
| Full Node test suite, including authorised local Cooked opt-ins | 168 passed, 0 failed, 0 skipped |
| Full engineer browser suite, including separately exercised fresh/retained Cooked opt-ins | 31 passed, 0 failed across runs |
| Independent Workshop coordinate/terminal oracle | 18 release pairings; 432 actual SQLite ledgers; 1,080 rows; 432 evidence references |
| Independent predicate truth table | 2,560/2,560 combinations |
| Invalid API input and concurrent same-key executions | 10 malformed requests tested; 12 concurrent submissions produced one accepted execution |
| Stateless wrapper regression suite | 36 comparisons; 216 actual isolated SQLite executions |
| Built judge preview | Real HTTP results, malformed input, abstention, stale/late responses, provenance binding, keyboard and focus at 1440 and 390 px |
| Screenshot-directed landing check | Desktop 1867/1440 and mobile 390/320 px; normal animation pixel changes and scroll-driven atmospheric motion; static reduced-motion presentation |
| Automated judge accessibility scan | Six sampled axe-core WCAG A/AA states with no automated violations; not exhaustive accessibility certification |

Screenshots in the README are actual branch-local browser captures, not the public Vercel alias. GitHub Actions and separate Vercel preview acceptance remain distinct checks. The public wrapper intentionally has no persistent operator sessions and displays recorded, not live, Cooked integration.


### Follow-up race regressions

The initial remote Windows and Linux runs exposed a queued dialog-close focus race and an assertion that could accidentally match a stale verdict while a replacement comparison was still executing. The dialog handler now preserves newer outside focus, and the independent hosted acceptance requires a new server-issued comparison receipt, current marker and enabled export. A further deterministic held-response test detected that a late wording approval could label a different comparison as approved; captured comparison/evidence, submitted wording and mounted-control checks now bind these asynchronous responses to their actual owner. These are regression gates, not timeout-only retries.


### Graphite and jade design revision

The existing first-scroll motion geometry, expansion/fade timing and atmospheric reveal were retained. Only their visual treatment changed, with coordinated local Archivo, Inter and Geist Mono font assets, a refreshed mark/favicon, and consistent controls, evidence cards and record glyphs. The hosted regression test additionally checks that the five rendered record markers correspond to the actual seeded A→B ledger counts and that no markers appear when trusted evidence is withheld. The local engineer workspace uses matching palette tokens without changing its persistence or review behavior.
