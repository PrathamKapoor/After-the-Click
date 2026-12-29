# Current checkpoint

Last updated: 2026-12-29 (UTC) · autonomous product completion campaign ·
head `abc4717` on `product/next`.

## Branch note (recorded discrepancy)

`origin/main` does **not** contain the product campaign (it remains at the
stable release tip `9974946`; `bcd818d` is not an ancestor). Development
therefore continued on `product/next`, the existing branch that carries the
campaign work. Fast-forwarding `main` to `product/next` after acceptance is a
one-command owner action; the stable deployment (`aftertheclick.vercel.app`)
was never touched.

## Commits this session

| Commit | Content |
|---|---|
| `8d515ab` | Investigation engine: typed obligations, atc-eval-3 deterministic evaluation, full lifecycle (plan → experiment → evidence → verdict → findings), retry-probe target, machine+human reports |
| `abc4717` | Investigation timeline UI, obligation review actions, live step timeline, findings + report download; local no-auth demonstration driver |

## Verification record

| Check | Command | Result |
|---|---|---|
| Typecheck / lint | `npm run typecheck`, `npm run lint` | clean |
| Node suite | `node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs` | **255 pass / 0 fail / 7 skipped** (was 249; +6 campaign tests) |
| Browser suite | `node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line` | 31 passed / 6 skipped |
| Preview smoke | `node scripts/smoke-workspace.mjs` | 7/7 pass (anonymous demo byte-for-byte unaffected) |
| Local demo (no auth) | `node scripts/demo-investigation.mjs` | full workflow in 1.0 s: session → project → import → discovery → obligations → review → investigation → **real runner execution** → verdict `supported` from durable evidence → finding → machine+human report export |
| Mutant detection | `node fixtures/retry-probe-target.mjs --behavior duplicate` + atc-eval-3 | verdict `contradicted`, duplicate rows counted — the apparatus detects violations, it does not rubber-stamp |
| Cooked repo (real) | `node scripts/integrate-cooked.mjs` | generic pipeline onboards PrathamKapoor/Cooked at HEAD (100 files) |

## Campaign priorities — status

| Priority | Status |
|---|---|
| Autonomous investigation engine | **implemented and verified** (deterministic; inference providers optional and not required) |
| Typed contract evaluation | **implemented and verified** (atc-eval-3; frozen v1/v2 untouched) |
| Runner + collector integration | **implemented and verified** (structured sqlite/http evidence from real execution) |
| Generic onboarding | **implemented and verified** (real public repo end-to-end) |
| Findings + reproducibility | **implemented and verified** (atc-report-1 exports) |
| Frontend investigation workflow | **implemented** (timeline, verdicts, reports; browser-asserted) |
| Real app investigations (Cooked/StudyPilot runtime) | **partially verified** — onboarding proven against the real Cooked repository; runtime execution of the actual apps through the runner remains open (documented gap) |
| Deployment of `aftertheclick-next` | **blocked locally** — no Vercel CLI credentials on this machine; branch is pushed and ready |

## Deferred authentication (next campaign inputs)

- Google OAuth credentials exist in Vercel but auth is not functional there yet.
- **Recorded discrepancy:** Vercel's Neon integration supplies `POSTGRES_URL`
  while the platform expects `DATABASE_URL` — the platform's env layer must
  accept the Neon-prefixed variable (or an owner alias must be added).
- Nothing was weakened: authenticated endpoints remain session-gated, no
  anonymous exposure, no fake login flows. Local usability is provided by the
  isolated demonstration driver on loopback only.

## Next campaign priorities

1. Wire evidence verdicts into the frozen evaluator archives (16/17 bridge).
2. Cooked/StudyPilot runtime execution through the runner (manifest for their
   own dev servers + collectors against their stores).
3. Accept `POSTGRES_URL` env alias; verify live Neon + hosted auth.
4. Deploy `aftertheclick-next` from the verified branch.
5. Organizations, deeper IA, containerized runner isolation (Build 21/22).
