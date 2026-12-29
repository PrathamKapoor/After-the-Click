# Current checkpoint

Last updated: 2026-12-29 (UTC) · Builds 18–23 campaign · head `5250a91` on `product/next`.

## Commits this campaign

| Commit | Content |
|---|---|
| `8d515ab` | Investigation engine: obligations, atc-eval-3, full lifecycle, retry-probe target, reports |
| `abc4717` | Investigation timeline UI + local no-auth demonstration driver |
| `6d480e3` | Checkpoint + worker ledger |
| `d680c6c` | **Build 18** evidence integrity (atc-eval-4): effect bindings, record identity, partial-observation semantics, predicate semantics, invalidation; **Build 19** application-bound execution (bindings, no silent sample substitution, CAS advancement) |
| `5250a91` | **Build 22** runner environment allowlist + secret isolation; **Build 23** superseded-finding UI markers |

## Verification record

| Check | Command | Result |
|---|---|---|
| Typecheck / lint | `npm run typecheck`, `npm run lint` | clean |
| Node suite | `node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs` | **264 tests · 257 pass / 0 fail / 7 skipped** |
| Browser suite | `node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line` | **31 passed / 6 skipped** |
| Preview smoke | `node scripts/smoke-workspace.mjs` | **7/7 pass** |
| Defect reproduction | 5 source-inspection findings | **all reproduced, all fixed, regression-tested** |
| Demo (no auth) | `node scripts/demo-investigation.mjs` | binding-approved flow, real runner execution, verdict `supported`, report exported, 1.0 s |
| Mutant detection | seeded duplicate via real runner | verdict `contradicted`, duplicates counted |

## Reproduced and fixed defects (Build 18)

| Defect | Before | After |
|---|---|---|
| A · Effect scope | `notification_jobs` evidence certified a `/bookings` obligation as `supported` | Excluded with diagnostic; unbound obligations never decide |
| B · Partial reads | Two rows in a partial exactly-once read stayed `unresolved` | Distinct excess witnesses `contradict` from any read; complete-read requirement only for *establishing* |
| B · Upper bound | One witness in a partial read could imply `<= 1` | Explicit `unresolved` ("lower bound") |
| C · Record identity | The same record observed twice counted twice → false `contradicted` | Deduplicated per scope; conflicts force `unresolved` with diagnostic |
| D · Predicate semantics | `same_value_on_repeat` used row counts; idempotent-retry accepted without response evidence | Value observations required; response evidence required |

## Feature classification

| Feature | Status |
|---|---|
| Evidence integrity (atc-eval-4) | IMPLEMENTED AND VERIFIED |
| Application-bound execution | IMPLEMENTED AND VERIFIED |
| Concurrent-advance protection (CAS) | IMPLEMENTED AND VERIFIED |
| Evidence invalidation → finding supersession | IMPLEMENTED AND VERIFIED |
| Runner environment hardening | IMPLEMENTED AND VERIFIED |
| Investigation lifecycle + reports | IMPLEMENTED AND VERIFIED |
| Real-app onboarding (Cooked repo import) | IMPLEMENTED AND VERIFIED (import path) |
| Real-app runtime execution (Cooked/StudyPilot apps) | BLOCKED (app runtimes unavailable in this environment; recorded) |
| Release comparison UI | NOT IMPLEMENTED (CLI comparison exists; UI pending) |
| Guidance registry UI | PARTIALLY VERIFIED (obligations carry titles/wording; standalone registry view pending) |
| Containerized runner isolation | NOT IMPLEMENTED (documented limitation) |
| Hosted deployment of `aftertheclick-next` | BLOCKED (no Vercel CLI credentials on this machine) |

## Deferred authentication

Untouched per instruction. Recorded: Vercel Neon integration supplies
`POSTGRES_URL` while the platform expects `DATABASE_URL` — the env layer must
accept the alias (or an owner sets both). No weakening, no anonymous exposure,
no fake flows.

## Next priorities

1. Real-app runtime bindings for Cooked/StudyPilot (their dev servers + collectors).
2. Release comparison UI on top of the existing CLI comparison engine.
3. Guidance registry as a first-class view.
4. `POSTGRES_URL` acceptance + hosted auth verification + deploy `aftertheclick-next`.
5. Containerized runner isolation.
