# Current checkpoint

> **Builds 41–48 local review candidate:** see [integrated independent acceptance](../campaign-41-48/ACCEPTANCE.md). New review branch is not deployed; previous evidence is historical.

## 2026-12-30 — Builds 34–40 independent hardening candidate

See [campaign acceptance and reproduction](BUILD34-40-ACCEPTANCE.md). This supersedes broad readiness claims in the earlier historical checkpoint; prior releases/results are preserved below. Exact tested product code `57b4fa31c43dd25e195385f111103d696cc02703`, integrated from `d56a3462f5cf34005ee7318d14b948016a5907a6` on a separate local campaign branch, not pushed or deployed.

- Full Node 310 passed, 0 failed, 7 skipped; engineer browser 31 passed, 0 failed, 6 skipped (fallback Chromium).
- Original evaluator probes 11/11; original fabricated readback unresolved; authorized security regressions and lifecycle races pass. Earlier verdicts are historical until rerun under atc-eval-6.
- Local CI safe/duplicate/withheld verified, external Python commerce 7/7 executed and conflict evaluator control, actual StudyPilot practice-save 3/3, direct HTTP+SQLite two controls.
- Six-step onboarding and result-first UX verified at five widths. Stable public demo and original features are preserved.
- Generic Cooked bootstrap unresolved; hosted PR/OAuth/Neon and exact new deployment not executed. Production isolation and generalized multi-collector/fault support remain required.


Last updated: 2026-12-29 (UTC) · final integration and release campaign ·
head `1242596` on `product/next`.

## Commits this campaign

| Commit | Content |
|---|---|
| `549f4ad` | **Build 29**: Cooked evidence attribution corrected (contamination reproduced, collection contract fixed, unmodified app supported, seeded mutant contradicted) |
| `1242596` | **Builds 30+32**: guidance registry + release comparison workbench (API + UI); POSTGRES_URL precedence |

## Verification record

| Check | Command | Result |
|---|---|---|
| Typecheck / lint | clean | — |
| Node suite | `node --test --test-concurrency=2` | **270 tests · 263 pass / 0 fail / 7 skipped** |
| Browser suite | 31 passed / 6 skipped | — |
| Smoke | 7/7 pass | — |
| Cooked corrected run | unmodified app, one identity | **1 attributed record; retry returned same ticket; verdicts: supported (at-most-once), supported (idempotent-retry)** |
| Cooked seeded mutant | labelled mutation, reverted after run | **2 attributed records; verdict: contradicted** |
| Contamination control | 2 unrelated orders in store | excluded; no false duplicate |

## Definition of done

| # | Criterion | Status |
|---|---|---|
| 1 | External evidence correctly attributed | **done** (attribution contract + tests + corrected runs) |
| 2 | Cooked fault-schedule experiments independently verified | **partial** (unmodified retry, seeded mutant, contamination control run; native-503 and response-loss need an in-application fault schedule — documented) |
| 3 | No false duplicate verdict from unrelated records | **done** (permanent regression tests) |
| 4 | Working guidance registry | **done** (API + UI) |
| 5 | Working release comparison interface | **done** (API + UI, self-check labelled) |
| 6 | Practical developer onboarding | **partial** (demo driver is the path; independent-worker exercise not run) |
| 7 | Verified CI gate | **done** (CLI + CI examples with adversarial tests, prior campaigns) |
| 8 | Documented and tested execution isolation | **partial** (env allowlist, credential separation, disposable dirs tested; container isolation documented as unavailable here) |
| 9 | Verified release candidate | **done** (`1242596`, all suites green) |
| 10 | Next deployment | **BLOCKED** (no Vercel CLI credentials on this machine — precise handoff below) |

## Deployment handoff (exact)

- Project: the Vercel project bound to `aftertheclick-next.vercel.app`
- Accepted revision: `1242596` (branch `product/next`)
- Build: `npm run build` (root builds judge-web via existing scripts) — Vercel
  project settings should match the existing stable project except the
  production branch = `product/next`
- Required environment variables: `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `BETTER_AUTH_SECRET`,
  `DATABASE_URL` **or** `POSTGRES_URL` (Neon integration supplies the
  latter; both accepted, DATABASE_URL wins),
  `PUBLIC_ORIGIN=https://aftertheclick-next.vercel.app`
- Migration command: `DATABASE_URL=<neon-url> node scripts/db-migrate.mjs`
  (run once against the authorized Next database; non-destructive,
  idempotent)
- Deploy command: `vercel deploy --prod` from the accepted revision with the
  Next project linked
- Post-deploy smoke: `GET /` (signed-out demo), `GET /api/version`,
  `GET /api/workspace/overview` → 401 JSON (never a bypass), judge flows

## Branch consolidation note

`origin/main` was re-checked this campaign: it remains at the stable release
tip; the campaign branch is ahead. Consolidation onto `main` requires first
verifying the Vercel project-to-branch relationships so no competition
deployment triggers; archival references (`alt`, release tags) are retained.
