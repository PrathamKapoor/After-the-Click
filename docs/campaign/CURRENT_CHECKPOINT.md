# Current checkpoint

Last updated: 2026-12-29 (UTC) · final product completion campaign · release
candidate `11e1773` on `product/next`.

## Branch relationship

`origin/main` remains at the stable release tip (`9974946`) — it does **not**
contain the product campaign. `product/next` is the campaign branch, ten
commits ahead of `main`, zero behind. Fast-forwarding `main` after acceptance
is a one-command owner action; the stable deployment was never touched.

## Commits this campaign

| Commit | Content |
|---|---|
| `8d515ab` | Investigation engine: obligations, atc-eval-3, lifecycle, reports |
| `abc4717` | Investigation timeline UI + local no-auth demonstration driver |
| `6d480e3` | Checkpoint + ledger |
| `d680c6c` | Build 18 evidence integrity (atc-eval-4) + Build 19 application-bound execution |
| `5250a91` | Build 22 runner environment allowlist + superseded-finding UI |
| `2fd80c5` | Campaign docs |
| `f736b76` | **Build 24 correctness closure** (atc-eval-5, atomic advancement, free polling, predicate semantics) |
| `11e1773` | **Build 25 real Cooked application investigation** |

## Verification record (release candidate `11e1773`)

| Check | Command | Result |
|---|---|---|
| Typecheck / lint | `npm run typecheck`, `npm run lint` | clean |
| Node suite (working tree) | `node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs` | **267 tests · 260 pass / 0 fail / 7 skipped** |
| Node suite (fresh clone) | clone at `11e1773` → `npm ci` → same suite | **260 pass / 0 fail / 7 skipped** (identical) |
| Browser suite | `node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line` | 31 passed / 6 skipped |
| Preview smoke | `node scripts/smoke-workspace.mjs` | 7/7 pass |
| Demo (no auth) | `node scripts/demo-investigation.mjs` | binding-approved flow, real runner execution, verdict `supported`, report exported |
| Real application | `node fixtures/cooked-experiment.mjs …` against real `next dev` Cooked | **2 distinct Confirmed orders from a repeated booking** — retry-safety obligation contradicted by independent durable readback (`docs/campaign/evidence/cooked-real-execution.json`) |

## Acceptance criteria status

### P0 — all established

| Criterion | Status |
|---|---|
| No decisive verdict from the wrong execution scope | **established** (fallback removed; regression test: wrong-scope unresolved) |
| No false upper-bound support from incomplete evidence | **established** (one witness in partial read = unresolved; two distinct witnesses refute) |
| No duplicate jobs from concurrent advancement | **established** (checkpoint CAS with re-read; 5 concurrent calls → 1 job, 1 step) |
| Polling does not consume investigation steps | **established** (10 polls → 0 steps; slow-but-successful experiment completes) |
| Cancellation cannot be overwritten by late completion | **established** (terminal writes guarded on non-terminal status; late runner completion refused) |
| Actual application revision identity is verified | **established** (bindings pin the revision digest; revision mismatch → unresolved) |
| Sample fixture never silently substituted | **established** (missing binding → explicit stop; sample only for flagged sample projects) |
| Evidence withdrawal invalidates current findings | **established** (supersession with reason; UI + reports mark it) |
| Stable competition deployment unchanged | **established** (no promotion; `aftertheclick.vercel.app` untouched) |

### P1

| Criterion | Status |
|---|---|
| Real Cooked application investigation | **established** (repetition scenario; fault-schedule variants documented, not run) |
| Real StudyPilot investigation | **BLOCKED** (no authorized checkout resolvable here) |
| Complete guidance registry | NOT IMPLEMENTED (obligations carry titles/wording; standalone view pending) |
| Release comparison workbench | NOT IMPLEMENTED (CLI comparison engine exists; UI pending) |
| Practical CLI + CI | IMPLEMENTED BUT PARTIALLY VERIFIED (CLI validate/compare/gate with receipts, exit codes, CI examples, adversarial CI tests) |
| Independent onboarding exercise | PARTIALLY VERIFIED (demo driver is the onboarding path; independent-worker exercise not run this campaign) |
| Restricted runner execution | PARTIALLY VERIFIED (env allowlist, credential separation, disposable dirs, budgets; container isolation pending) |
| Verified Next deployment | **BLOCKED** (no Vercel CLI credentials on this machine) |

## Deferred authentication

Google Sign-In untouched. Recorded: Vercel Neon supplies `POSTGRES_URL`
while the platform expects `DATABASE_URL`; the env layer must accept the
alias. No weakening, no anonymous exposure, no fake flows. Local usability
runs through the loopback-only demonstration session.

## Next priorities

1. Deploy `aftertheclick-next` from `11e1773` (owner/authorized CLI).
2. Cooked fault-schedule experiments (native 503, response loss, seeded
   duplicate, non-regression control, withheld evidence) on the same binding.
3. StudyPilot checkout + investigation.
4. Guidance registry + release comparison views.
5. `POSTGRES_URL` acceptance + hosted auth verification.
6. Containerized runner isolation.
